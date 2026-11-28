import httpStatus from "http-status";
import { config } from "../../config/index.js";
import type {
  BillStatus,
  ConnectionType,
  Payment,
  Prisma,
  UserRole,
} from "../../generated/prisma/client.js";
import { type BkashResult, bkash, isBkashSuccess } from "../../lib/bkash.js";
import { sendEmail } from "../../lib/mailer.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { buildInvoicePdf } from "../../utils/invoicePdf.js";
import { notifyUsers } from "../../utils/notify.js";
import { buildMeta, getPagination, queryEnum, queryString } from "../../utils/pagination.js";
import { FLAT_RATES, RESIDENTIAL_SLABS, type TCreateBill, VAT_RATE } from "./bill.interface.js";

type TActor = { userId: string; role: UserRole };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Energy charge + 5 % VAT. Returns a line-by-line breakdown so the customer can see the maths. */
export const calculateBill = (units: number, type: ConnectionType) => {
  const lines: { slab: string; units: number; rate: number; amount: number }[] = [];

  if (type === "RESIDENTIAL") {
    let remaining = units;
    let lower = 0;
    for (const { upTo, rate } of RESIDENTIAL_SLABS) {
      if (remaining <= 0) break;
      const inSlab = Math.min(remaining, upTo - lower);
      lines.push({
        slab: `${lower + 1}-${upTo === Number.POSITIVE_INFINITY ? "∞" : upTo}`,
        units: inSlab,
        rate,
        amount: round2(inSlab * rate),
      });
      remaining -= inSlab;
      lower = upTo;
    }
  } else {
    const rate = FLAT_RATES[type];
    lines.push({ slab: "flat", units, rate, amount: round2(units * rate) });
  }

  const energyCharge = round2(lines.reduce((s, l) => s + l.amount, 0));
  const vat = round2(energyCharge * VAT_RATE);
  const amount = round2(energyCharge + vat);
  const effectiveRate = units ? round2(energyCharge / units) : 0;
  return { lines, energyCharge, vat, amount, effectiveRate };
};

const nextMonth15th = (billingMonth: string) => {
  const [y, m] = billingMonth.split("-").map(Number);
  return new Date(Date.UTC(m === 12 ? y + 1 : y, m % 12, 15, 17, 59, 59)); // 23:59 Dhaka time
};

const create = async (actorId: string, payload: TCreateBill) => {
  const customer = await prisma.customer.findFirst({
    where: { id: payload.customerId, isDeleted: false },
    select: { id: true, userId: true, connectionType: true, meterNumber: true },
  });
  if (!customer) throw new AppError(httpStatus.NOT_FOUND, "Customer not found");

  const calc = calculateBill(payload.unitsConsumed, customer.connectionType);

  // The @@unique([customerId, billingMonth]) constraint makes double billing impossible (409)
  const bill = await prisma.$transaction(async (tx) => {
    const created = await tx.bill.create({
      data: {
        customerId: customer.id,
        billingMonth: payload.billingMonth,
        unitsConsumed: payload.unitsConsumed,
        ratePerUnit: calc.effectiveRate,
        amount: calc.amount,
        dueDate: payload.dueDate ?? nextMonth15th(payload.billingMonth),
      },
    });
    await notifyUsers(
      [customer.userId],
      "BILL",
      `Bill for ${payload.billingMonth}`,
      `৳${calc.amount} for ${payload.unitsConsumed} kWh. Due ${created.dueDate.toDateString()}.`,
      tx,
    );
    await writeAudit(
      {
        actorId,
        action: "BILL_CREATED",
        entity: "Bill",
        entityId: created.id,
        metadata: { amount: calc.amount, billingMonth: payload.billingMonth },
      },
      tx,
    );
    return created;
  });
  return { ...bill, breakdown: calc };
};

const scopeFor = async (actor: TActor): Promise<Prisma.BillWhereInput> => {
  if (actor.role === "ADMIN") return {};
  const customer = await prisma.customer.findUnique({ where: { userId: actor.userId } });
  return { customerId: customer?.id ?? "none" };
};

/** Marks unpaid bills past their due date as OVERDUE (called by cron and on reads for serverless). */
const syncOverdueBills = async () => {
  const { count } = await prisma.bill.updateMany({
    where: { status: "UNPAID", dueDate: { lt: new Date() }, isDeleted: false },
    data: { status: "OVERDUE" },
  });
  return count;
};

const getAll = async (actor: TActor, query: Record<string, unknown>) => {
  await syncOverdueBills();
  const { page, limit, skip, orderBy } = getPagination(
    query,
    ["createdAt", "billingMonth", "amount", "dueDate"],
    "billingMonth",
  );
  const andConditions: Prisma.BillWhereInput[] = [{ isDeleted: false }, await scopeFor(actor)];
  const status = queryEnum<BillStatus>(query.status, ["UNPAID", "PAID", "OVERDUE"], "status");
  if (status) andConditions.push({ status });
  const billingMonth = queryString(query.billingMonth);
  if (billingMonth) andConditions.push({ billingMonth });
  const customerId = queryString(query.customerId);
  if (customerId) andConditions.push({ customerId });
  const searchTerm = queryString(query.searchTerm);
  if (searchTerm) {
    andConditions.push({
      customer: {
        OR: [
          { meterNumber: { contains: searchTerm, mode: "insensitive" } },
          { user: { name: { contains: searchTerm, mode: "insensitive" } } },
        ],
      },
    });
  }
  const where: Prisma.BillWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.bill.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: {
        customer: { select: { meterNumber: true, user: { select: { name: true } } } },
      },
    }),
    prisma.bill.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

const getById = async (actor: TActor, id: string) => {
  await syncOverdueBills();
  const bill = await prisma.bill.findFirst({
    where: { AND: [{ id, isDeleted: false }, await scopeFor(actor)] },
    include: {
      customer: {
        select: {
          meterNumber: true,
          connectionType: true,
          address: true,
          user: { select: { name: true, email: true } },
        },
      },
      payment: {
        select: { id: true, status: true, amount: true, bkashTrxId: true, paidAt: true },
      },
    },
  });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  return { ...bill, breakdown: calculateBill(bill.unitsConsumed, bill.customer.connectionType) };
};

const softDelete = async (actorId: string, id: string) => {
  const bill = await prisma.bill.findFirst({ where: { id, isDeleted: false } });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  if (bill.status === "PAID")
    throw new AppError(httpStatus.BAD_REQUEST, "A paid bill can't be deleted");
  const deleted = await prisma.bill.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  await writeAudit({ actorId, action: "BILL_DELETED", entity: "Bill", entityId: id });
  return deleted;
};

// =====================================================================================
// bKash payment (same shape as the reference's payAppointment + bookAppointmentCallback)
// =====================================================================================

/**
 * Step 1 — the customer asks to pay a bill.
 * The amount comes from OUR database, never from the request. One Payment row per bill:
 * a retry after a failed/cancelled attempt updates the same row (merchantInvoiceNumber = bill id).
 */
const payBill = async (userId: string, billId: string) => {
  const bill = await prisma.bill.findFirst({
    where: { id: billId, isDeleted: false, customer: { userId } },
    include: { customer: { select: { user: { select: { email: true } } } }, payment: true },
  });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  if (bill.status === "PAID" || bill.payment?.status === "PAID") {
    throw new AppError(httpStatus.BAD_REQUEST, "This bill is already paid");
  }
  if (Number(bill.amount) <= 0) {
    throw new AppError(httpStatus.BAD_REQUEST, "Zero-amount bills do not require online payment");
  }

  const amount = Number(bill.amount).toFixed(2);
  const payerReference = bill.customer.user.email;

  // The HTTP call to bKash happens OUTSIDE any DB transaction: a slow gateway must not hold DB locks
  const created = await bkash.createPayment({
    amount,
    payerReference,
    merchantInvoiceNumber: bill.id,
  });
  if (!isBkashSuccess(created) || !created.paymentID || !created.bkashURL) {
    throw new AppError(
      httpStatus.BAD_GATEWAY,
      `bKash create payment failed: ${created.statusMessage ?? created.errorMessage ?? "unknown"} (${created.statusCode ?? created.errorCode ?? "-"})`,
    );
  }

  const payment = await prisma.payment.upsert({
    where: { billId: bill.id },
    create: {
      billId: bill.id,
      userId,
      amount,
      merchantInvoiceNumber: bill.id,
      bkashPaymentId: created.paymentID,
      payerReference,
      gatewayResponse: created as Prisma.InputJsonValue,
    },
    update: {
      status: "UNPAID",
      amount,
      bkashPaymentId: created.paymentID,
      bkashTrxId: null,
      gatewayResponse: created as Prisma.InputJsonValue,
    },
  });
  await writeAudit({
    actorId: userId,
    action: "PAYMENT_INITIATED",
    entity: "Payment",
    entityId: payment.id,
    metadata: { billId, bkashPaymentId: created.paymentID, amount },
  });

  return { paymentId: payment.id, bkashPaymentId: created.paymentID, paymentUrl: created.bkashURL };
};

/** Emails the PDF receipt. A failed email must never undo a successful payment. */
const sendReceipt = async (paymentId: string) => {
  const p = await prisma.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: {
      bill: {
        include: { customer: { include: { user: { select: { name: true, email: true } } } } },
      },
    },
  });
  const { customer } = p.bill;
  const calc = calculateBill(p.bill.unitsConsumed, customer.connectionType);
  const pdf = await buildInvoicePdf({
    customerName: customer.user.name,
    customerEmail: customer.user.email,
    meterNumber: customer.meterNumber,
    address: customer.address,
    billingMonth: p.bill.billingMonth,
    unitsConsumed: p.bill.unitsConsumed,
    breakdown: calc.lines,
    vat: calc.vat,
    amount: Number(p.amount).toFixed(2),
    trxID: p.bkashTrxId ?? "-",
    paymentID: p.bkashPaymentId ?? "-",
    paidAt: p.paidAt ?? new Date(),
  });
  await sendEmail(
    customer.user.email,
    `Payment receipt: ${p.bill.billingMonth} electricity bill`,
    "paymentReceipt",
    {
      name: customer.user.name,
      amount: Number(p.amount).toFixed(2),
      billingMonth: p.bill.billingMonth,
      trxID: p.bkashTrxId,
    },
    [{ filename: `receipt-${p.bill.billingMonth}.pdf`, content: pdf }],
  );
};

const resultUrl = (status: string, billId: string) =>
  `${config.client_url}/dashboard/bills?status=${status}&billId=${billId}`;

/**
 * Step 2 — bKash sends the customer's browser to
 *   /bills/payment/callback?paymentID=…&status=success|failure|cancel
 * Like the reference we EXECUTE and branch on status. Unlike a naive version, "success" in the
 * URL is only a hint (anyone can type it): the bill becomes PAID only if bKash's execute (or,
 * when execute is unclear, query) answers transactionStatus = "Completed" for the right amount.
 */
const paymentCallback = async (query: Record<string, unknown>) => {
  const { paymentID, status } = query;
  if (typeof paymentID !== "string" || !paymentID) {
    throw new AppError(httpStatus.BAD_REQUEST, "Payment Id Missing");
  }
  if (typeof status !== "string" || !status) {
    throw new AppError(httpStatus.BAD_REQUEST, "Payment Status is Missing");
  }

  const payment = await prisma.payment.findUnique({ where: { bkashPaymentId: paymentID } });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment Not Found!");
  const done = (s: string, urlStatus: string, extra: Record<string, unknown> = {}) => ({
    status: s,
    billId: payment.billId,
    ...extra,
    redirectUrl: resultUrl(urlStatus, payment.billId),
  });

  // Refresh / back button: a finished payment is reported, never changed
  if (payment.status !== "UNPAID") {
    return done(payment.status, payment.status.toLowerCase(), { alreadyProcessed: true });
  }

  if (status === "failure" || status === "cancel") {
    const newStatus = status === "cancel" ? "CANCELLED" : "FAILED";
    await prisma.payment.updateMany({
      where: { id: payment.id, status: "UNPAID" },
      data: { status: newStatus, gatewayResponse: { callbackStatus: status } },
    });
    return done(newStatus, status);
  }
  if (status !== "success") return done("UNPAID", "payment-failed");

  let executed = await bkash.executePayment(paymentID);
  // Execute can time out after the money moved, or say "already executed" on a refresh.
  // bKash's rule: when unsure, query the payment and trust its transactionStatus.
  if (!isBkashSuccess(executed) || !executed.transactionStatus) {
    executed = await bkash.queryPayment(paymentID);
  }

  if (!isCompletedFor(payment, executed)) {
    await prisma.payment.updateMany({
      where: { id: payment.id, status: "UNPAID" },
      data: { status: "FAILED", gatewayResponse: executed as Prisma.InputJsonValue },
    });
    return done("FAILED", "failure", {
      reason: executed.statusMessage ?? executed.transactionStatus,
    });
  }

  const settled = await settlePaid(payment, executed);
  return done("PAID", "success", { trxID: executed.trxID, alreadyProcessed: !settled });
};

/**
 * Marks payment + bill PAID in one transaction, then emails the receipt.
 * Shared by the callback and by manual verification (POST /payments/:paymentId/verify).
 * Returns false when someone else already settled it (idempotent).
 */
export const settlePaid = async (payment: Payment, executed: BkashResult) => {
  const settled = await prisma.$transaction(async (tx) => {
    // Only the first caller flips UNPAID → PAID, so a double callback can't pay twice
    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: "UNPAID" },
      data: {
        status: "PAID",
        bkashTrxId: executed.trxID,
        paidAt: new Date(),
        gatewayResponse: executed as Prisma.InputJsonValue,
      },
    });
    if (!count) return false;

    const bill = await tx.bill.update({
      where: { id: payment.billId },
      data: { status: "PAID", paidAt: new Date() },
    });
    await notifyUsers(
      [payment.userId],
      "PAYMENT",
      "Payment received",
      `৳${payment.amount} received via bKash for your ${bill.billingMonth} bill (TrxID ${executed.trxID}).`,
      tx,
    );
    await writeAudit(
      {
        actorId: payment.userId,
        action: "PAYMENT_SUCCEEDED",
        entity: "Payment",
        entityId: payment.id,
        metadata: { billId: payment.billId, trxID: executed.trxID, amount: executed.amount },
      },
      tx,
    );
    return true;
  });

  if (settled) {
    await sendReceipt(payment.id).catch((e) => console.error("Receipt email failed:", e.message));
  }
  return settled;
};

/** Did bKash really complete THIS payment for THIS amount? */
export const isCompletedFor = (payment: Payment, r: BkashResult) =>
  r.transactionStatus === "Completed" &&
  r.merchantInvoiceNumber === payment.merchantInvoiceNumber &&
  Math.round(Number(r.amount) * 100) === Math.round(Number(payment.amount) * 100);

export const BillServices = {
  create,
  getAll,
  getById,
  softDelete,
  payBill,
  paymentCallback,
  sendReceipt,
  syncOverdueBills,
};
