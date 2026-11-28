import httpStatus from "http-status";
import type { PaymentStatus, Prisma, UserRole } from "../../generated/prisma/client.js";
import { bkash, isBkashSuccess } from "../../lib/bkash.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { notifyUsers } from "../../utils/notify.js";
import { buildMeta, getPagination, queryEnum, queryString } from "../../utils/pagination.js";
import { isCompletedFor, settlePaid } from "../bill/bill.service.js";
import type { TRefundPayload } from "./payment.interface.js";

type TActor = { userId: string; role: UserRole };

// Paying happens in the bill module (POST /bills/:id/pay → GET /bills/payment/callback),
// like the reference keeps it in the appointment module. This module reads and manages payments.

const include = {
  bill: { select: { id: true, billingMonth: true, unitsConsumed: true, status: true } },
  user: { select: { id: true, name: true, email: true } },
} satisfies Prisma.PaymentInclude;

const list = async (where: Prisma.PaymentWhereInput, query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query, ["createdAt", "amount", "paidAt"]);
  const andConditions: Prisma.PaymentWhereInput[] = [where];
  const status = queryEnum<PaymentStatus>(
    query.status,
    ["UNPAID", "PAID", "FAILED", "CANCELLED", "REFUNDED"],
    "status",
  );
  if (status) andConditions.push({ status });
  const searchTerm = queryString(query.searchTerm);
  if (searchTerm) {
    andConditions.push({
      OR: [
        { bkashTrxId: { contains: searchTerm, mode: "insensitive" } },
        { payerReference: { contains: searchTerm, mode: "insensitive" } },
        { bill: { billingMonth: { contains: searchTerm } } },
      ],
    });
  }
  const finalWhere: Prisma.PaymentWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.payment.findMany({
      where: finalWhere,
      skip,
      take: limit,
      orderBy,
      omit: { gatewayResponse: true },
      include,
    }),
    prisma.payment.count({ where: finalWhere }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

const getMyPayments = (userId: string, query: Record<string, unknown>) => list({ userId }, query);

const getAllPayments = (query: Record<string, unknown>) => list({}, query);

const findScoped = async (actor: TActor, paymentId: string) => {
  const payment = await prisma.payment.findFirst({
    where: { id: paymentId, ...(actor.role === "ADMIN" ? {} : { userId: actor.userId }) },
    // Raw gateway payloads are for admins only
    omit: actor.role === "ADMIN" ? undefined : { gatewayResponse: true },
    include,
  });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found");
  return payment;
};

const getSinglePayment = (actor: TActor, paymentId: string) => findScoped(actor, paymentId);

/**
 * Backend verification: ask bKash (payment/status) about an UNPAID payment.
 * Rescues payments whose callback never arrived — e.g. the customer paid, then closed the tab.
 */
const verifyPayment = async (actor: TActor, paymentId: string) => {
  await findScoped(actor, paymentId);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  if (payment.status !== "UNPAID" || !payment.bkashPaymentId) {
    return { status: payment.status, changed: false };
  }

  const result = await bkash.queryPayment(payment.bkashPaymentId);
  if (!isBkashSuccess(result)) {
    throw new AppError(
      httpStatus.BAD_GATEWAY,
      `bKash query failed: ${result.statusMessage ?? result.errorMessage ?? "unknown"}`,
    );
  }
  if (isCompletedFor(payment, result)) {
    const changed = await settlePaid(payment, result);
    return { status: "PAID", changed, trxID: result.trxID };
  }
  return { status: payment.status, changed: false, gatewayStatus: result.transactionStatus };
};

/** Admin refund through bKash. The bill goes back to UNPAID because the money was returned. */
const refundPayment = async (actorId: string, paymentId: string, payload: TRefundPayload) => {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found");
  if (payment.status !== "PAID" || !payment.bkashPaymentId || !payment.bkashTrxId) {
    throw new AppError(httpStatus.BAD_REQUEST, "Only a completed bKash payment can be refunded");
  }
  const refundAmount = payload.amount ?? Number(payment.amount);
  if (refundAmount > Number(payment.amount)) {
    throw new AppError(httpStatus.BAD_REQUEST, "Refund can't be more than the amount paid");
  }

  const result = await bkash.refundPayment({
    paymentID: payment.bkashPaymentId,
    trxID: payment.bkashTrxId,
    amount: refundAmount.toFixed(2),
    reason: payload.reason,
  });
  if (!isBkashSuccess(result) || result.transactionStatus !== "Completed") {
    throw new AppError(
      httpStatus.BAD_GATEWAY,
      `bKash refund failed: ${result.statusMessage ?? result.errorMessage ?? "unknown"}`,
    );
  }

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id: paymentId, status: "PAID" },
      data: {
        status: "REFUNDED",
        refundTrxId: result.refundTrxID,
        refundAmount,
        refundReason: payload.reason,
        refundedAt: new Date(),
        gatewayResponse: result as Prisma.InputJsonValue,
      },
    });
    if (!count) {
      throw new AppError(httpStatus.CONFLICT, "Payment was already refunded or modified");
    }
    const updated = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      omit: { gatewayResponse: true },
    });
    const bill = await tx.bill.findUniqueOrThrow({ where: { id: payment.billId } });
    await tx.bill.update({
      where: { id: payment.billId },
      data: { status: bill.dueDate < new Date() ? "OVERDUE" : "UNPAID", paidAt: null },
    });
    await notifyUsers(
      [payment.userId],
      "PAYMENT",
      "Payment refunded",
      `৳${refundAmount.toFixed(2)} was refunded to your bKash wallet. Reason: ${payload.reason}`,
      tx,
    );
    await writeAudit(
      {
        actorId,
        action: "PAYMENT_REFUNDED",
        entity: "Payment",
        entityId: paymentId,
        metadata: { refundAmount, refundTrxID: result.refundTrxID, reason: payload.reason },
      },
      tx,
    );
    return updated;
  });
};

export const PaymentServices = {
  getMyPayments,
  getAllPayments,
  getSinglePayment,
  verifyPayment,
  refundPayment,
};
