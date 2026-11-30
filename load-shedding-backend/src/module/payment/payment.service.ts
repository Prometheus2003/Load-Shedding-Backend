import httpStatus from "http-status";
import type Stripe from "stripe";
import { config } from "../../config/index.js";
import type { PaymentStatus, Prisma, UserRole } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { getStripe } from "../../lib/stripe.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { notifyUsers } from "../../utils/notify.js";
import { buildMeta, getPagination, queryEnum, queryString } from "../../utils/pagination.js";
import { isSessionPaidFor, paymentIntentIdOf, settlePaid } from "../bill/bill.service.js";
import type { TRefundPayload } from "./payment.interface.js";

type TActor = { userId: string; role: UserRole };

// Checkout initiation lives in the bill module (POST /bills/:id/pay).
// This module handles signed Stripe webhooks, reading payments, manual re-verification, and refunds.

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
        { stripePaymentIntentId: { contains: searchTerm, mode: "insensitive" } },
        { stripeSessionId: { contains: searchTerm, mode: "insensitive" } },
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
    // Raw Stripe payloads are for admins only
    omit: actor.role === "ADMIN" ? undefined : { gatewayResponse: true },
    include,
  });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found");
  return payment;
};

const getSinglePayment = (actor: TActor, paymentId: string) => findScoped(actor, paymentId);

/**
 * Signed Stripe webhook handler (mounted before express.json in app.ts with express.raw()).
 * Verifies the cryptographic signature with STRIPE_WEBHOOK_SECRET so forged requests get 400.
 */
const handleWebhook = async (rawBody: Buffer, signature?: string) => {
  if (!config.stripe.webhook_secret) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, "Stripe webhook secret is not configured");
  }
  if (!signature) {
    throw new AppError(httpStatus.BAD_REQUEST, "Missing stripe-signature header");
  }

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(rawBody, signature, config.stripe.webhook_secret);
  } catch (err) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      `Invalid Stripe webhook signature: ${(err as Error).message}`,
    );
  }

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const payment = await prisma.payment.findUnique({ where: { stripeSessionId: session.id } });
      if (payment?.status !== "UNPAID") return { received: true, ignored: true };

      if (!isSessionPaidFor(payment, session)) {
        await prisma.payment.updateMany({
          where: { id: payment.id, status: "UNPAID" },
          data: { status: "FAILED", gatewayResponse: session as unknown as Prisma.InputJsonValue },
        });
        return { received: true, status: "FAILED" };
      }

      const settled = await settlePaid(payment, session);
      return { received: true, status: "PAID", settled };
    }

    case "checkout.session.expired": {
      const session = event.data.object as Stripe.Checkout.Session;
      await prisma.payment.updateMany({
        where: { stripeSessionId: session.id, status: "UNPAID" },
        data: { status: "CANCELLED", gatewayResponse: session as unknown as Prisma.InputJsonValue },
      });
      return { received: true, status: "CANCELLED" };
    }

    case "payment_intent.payment_failed": {
      const intent = event.data.object as Stripe.PaymentIntent;
      const billId = intent.metadata?.billId;
      if (billId) {
        await prisma.payment.updateMany({
          where: { billId, status: "UNPAID" },
          data: {
            status: "FAILED",
            stripePaymentIntentId: intent.id,
            gatewayResponse: intent as unknown as Prisma.InputJsonValue,
          },
        });
      }
      return { received: true, status: "FAILED" };
    }

    default:
      return { received: true, eventType: event.type };
  }
};

/**
 * Backend re-verification: asks Stripe directly about an UNPAID Checkout Session.
 * Rescues payments if the customer closed the browser before redirect and a webhook was delayed.
 */
const verifyPayment = async (actor: TActor, paymentId: string) => {
  await findScoped(actor, paymentId);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  if (payment.status !== "UNPAID" || !payment.stripeSessionId) {
    return { status: payment.status, changed: false };
  }

  let session: Stripe.Checkout.Session;
  try {
    session = await getStripe().checkout.sessions.retrieve(payment.stripeSessionId);
  } catch (err) {
    throw new AppError(httpStatus.BAD_GATEWAY, `Stripe query failed: ${(err as Error).message}`);
  }

  if (isSessionPaidFor(payment, session)) {
    const changed = await settlePaid(payment, session);
    return { status: "PAID", changed, paymentIntentId: paymentIntentIdOf(session) };
  }

  if (session.status === "expired") {
    await prisma.payment.updateMany({
      where: { id: payment.id, status: "UNPAID" },
      data: { status: "CANCELLED", gatewayResponse: session as unknown as Prisma.InputJsonValue },
    });
    return { status: "CANCELLED", changed: true, gatewayStatus: session.status };
  }

  return { status: payment.status, changed: false, gatewayStatus: session.payment_status };
};

/** Admin refund through Stripe. Restores the bill to UNPAID (or OVERDUE if past its due date). */
const refundPayment = async (actorId: string, paymentId: string, payload: TRefundPayload) => {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found");
  if (payment.status !== "PAID" || !payment.stripePaymentIntentId) {
    throw new AppError(httpStatus.BAD_REQUEST, "Only a completed Stripe payment can be refunded");
  }
  const refundAmount = payload.amount ?? Number(payment.amount);
  if (refundAmount > Number(payment.amount)) {
    throw new AppError(httpStatus.BAD_REQUEST, "Refund can't be more than the amount paid");
  }

  let refund: Stripe.Refund;
  try {
    refund = await getStripe().refunds.create({
      payment_intent: payment.stripePaymentIntentId,
      amount: Math.round(refundAmount * 100),
      reason: "requested_by_customer",
      metadata: {
        paymentId: payment.id,
        billId: payment.billId,
        adminReason: payload.reason,
      },
    });
  } catch (err) {
    throw new AppError(httpStatus.BAD_GATEWAY, `Stripe refund failed: ${(err as Error).message}`);
  }

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id: paymentId, status: "PAID" },
      data: {
        status: "REFUNDED",
        refundId: refund.id,
        refundAmount,
        refundReason: payload.reason,
        refundedAt: new Date(),
        gatewayResponse: refund as unknown as Prisma.InputJsonValue,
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
      `${refundAmount.toFixed(2)} ${payment.currency.toUpperCase()} was refunded via Stripe. Reason: ${payload.reason}`,
      tx,
    );
    await writeAudit(
      {
        actorId,
        action: "PAYMENT_REFUNDED",
        entity: "Payment",
        entityId: paymentId,
        metadata: { refundAmount, refundId: refund.id, reason: payload.reason },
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
  handleWebhook,
  verifyPayment,
  refundPayment,
};
