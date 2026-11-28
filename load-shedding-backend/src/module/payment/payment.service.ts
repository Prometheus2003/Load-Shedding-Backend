import httpStatus from "http-status";
import StripeSDK, { type Stripe } from "stripe";
import { config } from "../../config/index.js";
import type { PaymentStatus, Prisma, UserRole } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { getStripe } from "../../lib/stripe.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { notifyUsers } from "../../utils/notify.js";
import { buildMeta, getPagination } from "../../utils/pagination.js";
import type { TStripeSessionLike } from "./payment.interface.js";

type TActor = { userId: string; role: UserRole };

// Stripe amounts are in the smallest currency unit (poisha for BDT, cents for USD)
const toMinor = (amount: number) => Math.round(amount * 100);

/**
 * Step 1 — create a Stripe Checkout Session for an unpaid bill.
 * We never trust an amount from the client: it is read from OUR database.
 */
const initiate = async (userId: string, billId: string) => {
  const bill = await prisma.bill.findFirst({
    where: { id: billId, isDeleted: false, customer: { userId } },
    include: { customer: { select: { meterNumber: true, user: { select: { email: true } } } } },
  });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  if (bill.status === "PAID")
    throw new AppError(httpStatus.BAD_REQUEST, "This bill is already paid");

  const stripe = getStripe();

  // Only one live checkout per bill: expire any older pending session first
  const pending = await prisma.payment.findMany({ where: { billId, status: "PENDING" } });
  for (const p of pending) {
    await stripe.checkout.sessions.expire(p.stripeSessionId).catch(() => undefined);
    await prisma.payment.update({ where: { id: p.id }, data: { status: "CANCELLED" } });
  }

  const amount = Number(bill.amount);
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: bill.customer.user.email,
    client_reference_id: bill.id,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: config.stripe.currency,
          unit_amount: toMinor(amount),
          product_data: {
            name: `Electricity bill ${bill.billingMonth}`,
            description: `Meter ${bill.customer.meterNumber} · ${bill.unitsConsumed} kWh`,
          },
        },
      },
    ],
    metadata: { billId: bill.id, userId },
    // {CHECKOUT_SESSION_ID} is replaced by Stripe with the real id on redirect
    success_url: `${config.backend_url}/api/v1/payments/verify?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${config.backend_url}/api/v1/payments/cancel?session_id={CHECKOUT_SESSION_ID}`,
    expires_at: Math.floor(Date.now() / 1000) + 30 * 60, // 30 minutes
  });

  const payment = await prisma.payment.create({
    data: {
      billId: bill.id,
      userId,
      amount,
      currency: config.stripe.currency,
      stripeSessionId: session.id,
    },
  });
  await writeAudit({
    actorId: userId,
    action: "PAYMENT_INITIATED",
    entity: "Payment",
    entityId: payment.id,
  });

  return { paymentId: payment.id, checkoutUrl: session.url, sessionId: session.id, amount };
};

/**
 * Step 3 — mark a payment PAID. Called from the webhook AND from the success redirect,
 * so it MUST be idempotent: running it twice for the same session changes nothing the 2nd time.
 */
const markPaid = async (session: TStripeSessionLike) => {
  if (session.payment_status !== "paid") {
    throw new AppError(httpStatus.BAD_REQUEST, "Payment has not been completed");
  }

  const payment = await prisma.payment.findUnique({
    where: { stripeSessionId: session.id },
    include: { bill: true },
  });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found for this session");
  if (payment.status === "PAID") return { payment, alreadyProcessed: true };

  // Defence in depth: the amount Stripe charged must equal what we asked for
  if (session.amount_total !== toMinor(Number(payment.amount))) {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "FAILED" } });
    throw new AppError(httpStatus.BAD_REQUEST, "Paid amount does not match the bill");
  }

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id;

  const updated = await prisma.$transaction(async (tx) => {
    // Conditional update: only the first concurrent caller wins (webhook vs redirect race)
    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: "PENDING" },
      data: { status: "PAID", paidAt: new Date(), stripePaymentId: paymentIntentId },
    });
    if (!count) return null;

    await tx.bill.update({
      where: { id: payment.billId },
      data: { status: "PAID", paidAt: new Date() },
    });
    await notifyUsers(
      [payment.userId],
      "PAYMENT",
      "Payment received",
      `৳${payment.amount} received for your ${payment.bill.billingMonth} bill. Thank you!`,
      tx,
    );
    await writeAudit(
      {
        actorId: payment.userId,
        action: "PAYMENT_SUCCEEDED",
        entity: "Payment",
        entityId: payment.id,
        metadata: { billId: payment.billId, amount: Number(payment.amount), paymentIntentId },
      },
      tx,
    );
    return tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
  });

  return { payment: updated ?? payment, alreadyProcessed: !updated };
};

const setStatusBySession = async (sessionId: string, status: PaymentStatus) => {
  const { count } = await prisma.payment.updateMany({
    where: { stripeSessionId: sessionId, status: "PENDING" },
    data: { status },
  });
  return count;
};

/** Step 2a — Stripe calls us. The signature proves the request really came from Stripe. */
const handleWebhook = async (rawBody: Buffer, signature: string | undefined) => {
  if (!config.stripe.webhook_secret) {
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, "Webhook secret is not configured");
  }
  if (!signature) throw new AppError(httpStatus.BAD_REQUEST, "Missing Stripe-Signature header");

  let event: Stripe.Event;
  try {
    event = getStripeForWebhook().webhooks.constructEvent(
      rawBody,
      signature,
      config.stripe.webhook_secret,
    );
  } catch {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      "Invalid webhook signature: the request did not come from Stripe",
    );
  }

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      if (session.payment_status === "paid") await markPaid(session);
      break;
    }
    case "checkout.session.async_payment_failed":
      await setStatusBySession(event.data.object.id, "FAILED");
      break;
    case "checkout.session.expired":
      await setStatusBySession(event.data.object.id, "CANCELLED");
      break;
    default:
      // Acknowledge events we don't use, otherwise Stripe keeps retrying them
      break;
  }
  return { received: true, type: event.type };
};

/** Signature verification is pure crypto (HMAC with the webhook secret) and needs no API key. */
const getStripeForWebhook = () =>
  config.stripe.secret_key ? getStripe() : new StripeSDK("sk_test_signature_check_only");

/** Step 2b — the browser lands here after paying. We ask Stripe directly (never trust the URL alone). */
const verify = async (sessionId: string) => {
  const session = await getStripe().checkout.sessions.retrieve(sessionId);
  if (session.payment_status !== "paid") {
    return { status: "PENDING", message: "Payment not completed yet", sessionId };
  }
  const { payment, alreadyProcessed } = await markPaid(session);
  return {
    status: payment.status,
    alreadyProcessed,
    paymentId: payment.id,
    billId: payment.billId,
  };
};

const cancel = async (sessionId: string) => {
  await getStripe()
    .checkout.sessions.expire(sessionId)
    .catch(() => undefined);
  const count = await setStatusBySession(sessionId, "CANCELLED");
  return { cancelled: count > 0 };
};

const scopeFor = (actor: TActor): Prisma.PaymentWhereInput =>
  actor.role === "ADMIN" ? {} : { userId: actor.userId };

const getAll = async (actor: TActor, query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query, ["createdAt", "amount", "paidAt"]);
  const andConditions: Prisma.PaymentWhereInput[] = [scopeFor(actor)];
  if (typeof query.status === "string") {
    andConditions.push({ status: query.status as PaymentStatus });
  }
  if (typeof query.billId === "string") andConditions.push({ billId: query.billId });
  const where: Prisma.PaymentWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.payment.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: {
        bill: { select: { billingMonth: true, unitsConsumed: true } },
        user: { select: { name: true, email: true } },
      },
    }),
    prisma.payment.count({ where }),
  ]);
  return { data, meta: buildMeta(page, limit, total) };
};

const getById = async (actor: TActor, id: string) => {
  const payment = await prisma.payment.findFirst({
    where: { AND: [{ id }, scopeFor(actor)] },
    include: {
      bill: { select: { id: true, billingMonth: true, amount: true, status: true } },
      user: { select: { name: true, email: true } },
    },
  });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found");
  return payment;
};

export const PaymentServices = {
  initiate,
  markPaid,
  handleWebhook,
  verify,
  cancel,
  getAll,
  getById,
};
