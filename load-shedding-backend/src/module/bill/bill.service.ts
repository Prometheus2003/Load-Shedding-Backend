import httpStatus from "http-status";
import type Stripe from "stripe";
import { config } from "../../config/index.js";
import type {
  BillStatus,
  ConnectionType,
  Payment,
  Prisma,
  UserRole,
} from "../../generated/prisma/client.js";
import { sendEmail } from "../../lib/mailer.js";
import { prisma } from "../../lib/prisma.js";
import { getStripe } from "../../lib/stripe.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { buildInvoicePdf } from "../../utils/invoicePdf.js";
import { notifyUsers } from "../../utils/notify.js";
import { buildMeta, getPagination, queryEnum, queryString } from "../../utils/pagination.js";
import { FLAT_RATES, RESIDENTIAL_SLABS, type TCreateBill, VAT_RATE } from "./bill.interface.js";

type TActor = { userId: string; role: UserRole };

const round2 = (n: number) => Math.round(n * 100) / 100;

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
        select: {
          id: true,
          status: true,
          amount: true,
          currency: true,
          stripeSessionId: true,
          stripePaymentIntentId: true,
          paidAt: true,
        },
      },
    },
  });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  return { ...bill, breakdown: calculateBill(bill.unitsConsumed, bill.customer.connectionType) };
};

const softDelete = async (actorId: string, id: string) => {
  const bill = await prisma.bill.findFirst({ where: { id, isDeleted: false } });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  if (bill.status === "PAID") {
    throw new AppError(httpStatus.BAD_REQUEST, "A paid bill can't be deleted");
  }
  const deleted = await prisma.bill.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date() },
  });
  await writeAudit({ actorId, action: "BILL_DELETED", entity: "Bill", entityId: id });
  return deleted;
};

// =====================================================================================
// Stripe Checkout payment flow (create session → webhook & verify-on-return → receipt)
// =====================================================================================

export const paymentIntentIdOf = (session: Stripe.Checkout.Session): string | null =>
  typeof session.payment_intent === "string"
    ? session.payment_intent
    : (session.payment_intent?.id ?? null);

/** Did Stripe really complete THIS Checkout Session for THIS bill and THIS amount? */
export const isSessionPaidFor = (payment: Payment, session: Stripe.Checkout.Session) =>
  session.payment_status === "paid" &&
  (session.client_reference_id === payment.merchantInvoiceNumber ||
    session.metadata?.billId === payment.billId) &&
  session.amount_total === Math.round(Number(payment.amount) * 100);

/**
 * Where Stripe's return lands the customer on the FRONTEND (B7A7):
 *   paid / pending → /payment/success (the page polls until the bill reads PAID)
 *   cancelled      → /payment/cancel
 * CLIENT_URL may list several origins for CORS; the first one is the main frontend.
 */
const resultUrl = (status: string, billId: string) => {
  const client = config.client_url.split(",")[0].trim().replace(/\/+$/, "");
  const page = status === "cancelled" ? "cancel" : "success";
  return `${client}/payment/${page}?status=${status}&billId=${billId}`;
};

/**
 * Step 1 — the customer asks to pay a bill.
 * Amount is read strictly from OUR database (never from the request).
 * One Payment row per bill: retrying expires any previous open Checkout Session and reuses the row.
 */
const payBill = async (userId: string, billId: string) => {
  const bill = await prisma.bill.findFirst({
    where: { id: billId, isDeleted: false, customer: { userId } },
    include: {
      customer: { select: { meterNumber: true, user: { select: { email: true } } } },
      payment: true,
    },
  });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  if (bill.status === "PAID" || bill.payment?.status === "PAID") {
    throw new AppError(httpStatus.BAD_REQUEST, "This bill is already paid");
  }
  if (Number(bill.amount) <= 0) {
    throw new AppError(httpStatus.BAD_REQUEST, "Zero-amount bills do not require online payment");
  }

  const stripe = getStripe();

  // Expire any previous open checkout session so the customer can't pay twice in two tabs
  if (bill.payment?.status === "UNPAID" && bill.payment.stripeSessionId) {
    await stripe.checkout.sessions.expire(bill.payment.stripeSessionId).catch(() => {});
  }

  const amount = Number(bill.amount).toFixed(2);
  const unitAmount = Math.round(Number(bill.amount) * 100);
  const currency = config.stripe.currency;
  const payerReference = bill.customer.user.email;
  const backendBase = config.backend_url.replace(/\/+$/, "");

  // Network call to Stripe runs OUTSIDE any DB transaction so slow I/O never holds DB locks
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: payerReference,
      client_reference_id: bill.id,
      metadata: {
        billId: bill.id,
        userId,
        billingMonth: bill.billingMonth,
      },
      payment_intent_data: {
        metadata: {
          billId: bill.id,
          userId,
          billingMonth: bill.billingMonth,
        },
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency,
            unit_amount: unitAmount,
            product_data: {
              name: `Electricity Bill — ${bill.billingMonth}`,
              description: `${bill.unitsConsumed} kWh · Meter ${bill.customer.meterNumber}`,
            },
          },
        },
      ],
      success_url: `${backendBase}/api/v1/bills/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${backendBase}/api/v1/bills/payment/cancel?session_id={CHECKOUT_SESSION_ID}`,
    });
  } catch (err) {
    throw new AppError(
      httpStatus.BAD_GATEWAY,
      `Stripe checkout creation failed: ${(err as Error).message}`,
    );
  }

  if (!session.url) {
    throw new AppError(httpStatus.BAD_GATEWAY, "Stripe did not return a checkout URL");
  }

  const payment = await prisma.payment.upsert({
    where: { billId: bill.id },
    create: {
      billId: bill.id,
      userId,
      amount,
      currency,
      paymentGateway: "stripe",
      merchantInvoiceNumber: bill.id,
      stripeSessionId: session.id,
      payerReference,
      gatewayResponse: session as unknown as Prisma.InputJsonValue,
    },
    update: {
      status: "UNPAID",
      amount,
      currency,
      paymentGateway: "stripe",
      stripeSessionId: session.id,
      stripePaymentIntentId: null,
      paidAt: null,
      gatewayResponse: session as unknown as Prisma.InputJsonValue,
    },
  });

  await writeAudit({
    actorId: userId,
    action: "PAYMENT_INITIATED",
    entity: "Payment",
    entityId: payment.id,
    metadata: { billId, stripeSessionId: session.id, amount, currency },
  });

  return {
    paymentId: payment.id,
    sessionId: session.id,
    checkoutUrl: session.url,
  };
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
  const currency = p.currency.toUpperCase();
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
    currency,
    paymentIntentId: p.stripePaymentIntentId ?? "-",
    sessionId: p.stripeSessionId ?? "-",
    paidAt: p.paidAt ?? new Date(),
  });
  await sendEmail(
    customer.user.email,
    `Payment receipt: ${p.bill.billingMonth} electricity bill`,
    "paymentReceipt",
    {
      name: customer.user.name,
      amount: Number(p.amount).toFixed(2),
      currency,
      billingMonth: p.bill.billingMonth,
      paymentIntentId: p.stripePaymentIntentId ?? p.stripeSessionId ?? "-",
    },
    [{ filename: `receipt-${p.bill.billingMonth}.pdf`, content: pdf }],
  );
};

/**
 * Marks payment + bill PAID in one transaction, then emails the PDF receipt.
 * Shared by the signed webhook, success-URL return, and manual re-verify endpoint.
 * Returns false if another caller already settled it (idempotent).
 */
export const settlePaid = async (payment: Payment, session: Stripe.Checkout.Session) => {
  const paymentIntentId = paymentIntentIdOf(session);

  const settled = await prisma.$transaction(async (tx) => {
    // Only the first caller flips UNPAID → PAID, so webhook + redirect can't double-settle
    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: "UNPAID" },
      data: {
        status: "PAID",
        stripePaymentIntentId: paymentIntentId,
        paidAt: new Date(),
        gatewayResponse: session as unknown as Prisma.InputJsonValue,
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
      `${Number(payment.amount).toFixed(2)} ${payment.currency.toUpperCase()} received via Stripe for your ${bill.billingMonth} bill.`,
      tx,
    );
    await writeAudit(
      {
        actorId: payment.userId,
        action: "PAYMENT_SUCCEEDED",
        entity: "Payment",
        entityId: payment.id,
        metadata: {
          billId: payment.billId,
          stripeSessionId: session.id,
          stripePaymentIntentId: paymentIntentId,
          amountTotal: session.amount_total,
        },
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

/**
 * Step 2a — Stripe redirects the customer's browser here after Checkout:
 *   GET /api/v1/bills/payment/success?session_id=cs_...
 * Never trusts the query string alone: always asks Stripe directly for the session status.
 */
const paymentSuccess = async (sessionId?: string) => {
  if (!sessionId) throw new AppError(httpStatus.BAD_REQUEST, "session_id is missing");

  const payment = await prisma.payment.findUnique({ where: { stripeSessionId: sessionId } });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found");

  if (payment.status === "PAID") {
    return {
      status: "PAID",
      billId: payment.billId,
      paymentIntentId: payment.stripePaymentIntentId,
      alreadyProcessed: true,
      redirectUrl: resultUrl("success", payment.billId),
    };
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await getStripe().checkout.sessions.retrieve(sessionId);
  } catch (err) {
    throw new AppError(
      httpStatus.BAD_GATEWAY,
      `Stripe verification failed: ${(err as Error).message}`,
    );
  }

  if (!isSessionPaidFor(payment, session)) {
    return {
      status: payment.status,
      billId: payment.billId,
      gatewayStatus: session.payment_status,
      redirectUrl: resultUrl("pending", payment.billId),
    };
  }

  const settled = await settlePaid(payment, session);
  return {
    status: "PAID",
    billId: payment.billId,
    paymentIntentId: paymentIntentIdOf(session),
    alreadyProcessed: !settled,
    redirectUrl: resultUrl("success", payment.billId),
  };
};

/**
 * Step 2b — Stripe redirects here if the customer clicks Back / Cancel on Checkout:
 *   GET /api/v1/bills/payment/cancel?session_id=cs_...
 */
const paymentCancel = async (sessionId?: string) => {
  if (!sessionId) throw new AppError(httpStatus.BAD_REQUEST, "session_id is missing");

  const payment = await prisma.payment.findUnique({ where: { stripeSessionId: sessionId } });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found");

  if (payment.status === "UNPAID") {
    await prisma.payment.updateMany({
      where: { id: payment.id, status: "UNPAID" },
      data: { status: "CANCELLED" },
    });
  }

  return {
    status: payment.status === "UNPAID" ? "CANCELLED" : payment.status,
    billId: payment.billId,
    redirectUrl: resultUrl("cancelled", payment.billId),
  };
};

export const BillServices = {
  create,
  getAll,
  getById,
  softDelete,
  payBill,
  paymentSuccess,
  paymentCancel,
  syncOverdueBills,
};
