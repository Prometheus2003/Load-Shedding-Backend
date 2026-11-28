import httpStatus from "http-status";
import StripeSDK, { type Stripe } from "stripe";
import { config } from "../../config/index.js";
import type {
  Payment,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  UserRole,
} from "../../generated/prisma/client.js";
import { type BkashPaymentResult, bkash } from "../../lib/bkash.js";
import { prisma } from "../../lib/prisma.js";
import { getStripe } from "../../lib/stripe.js";
import { AppError } from "../../utils/AppError.js";
import { writeAudit } from "../../utils/auditLog.js";
import { notifyUsers } from "../../utils/notify.js";
import { buildMeta, getPagination } from "../../utils/pagination.js";
import type { TStripeSessionLike } from "./payment.interface.js";

type TActor = { userId: string; role: UserRole };

// Compare money in the smallest unit (poisha) to avoid floating-point surprises
const toMinor = (amount: number) => Math.round(amount * 100);

// =====================================================================================
// Shared: settle a payment (used by every gateway)
// =====================================================================================

/**
 * Marks a PENDING payment PAID and its bill PAID, in one transaction.
 * Called from webhooks, redirects and manual verification — possibly at the same time —
 * so it MUST be idempotent: `updateMany where status = PENDING` lets only the first caller win.
 */
const settle = async (
  payment: Payment,
  result: { transactionId?: string; paidAmount: number; raw: unknown },
) => {
  if (payment.status === "PAID") return { payment, alreadyProcessed: true };

  // Defence in depth: the gateway must have charged exactly what we asked for
  if (toMinor(result.paidAmount) !== toMinor(Number(payment.amount))) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: "FAILED", gatewayResponse: result.raw as Prisma.InputJsonValue },
    });
    throw new AppError(httpStatus.BAD_REQUEST, "Paid amount does not match the bill");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const { count } = await tx.payment.updateMany({
      where: { id: payment.id, status: "PENDING" },
      data: {
        status: "PAID",
        paidAt: new Date(),
        transactionId: result.transactionId,
        gatewayResponse: result.raw as Prisma.InputJsonValue,
      },
    });
    if (!count) return null; // someone else settled it a moment ago

    const bill = await tx.bill.update({
      where: { id: payment.billId },
      data: { status: "PAID", paidAt: new Date() },
    });
    await notifyUsers(
      [payment.userId],
      "PAYMENT",
      "Payment received",
      `৳${payment.amount} received via ${payment.provider} for your ${bill.billingMonth} bill (TrxID ${result.transactionId ?? "-"}).`,
      tx,
    );
    await writeAudit(
      {
        actorId: payment.userId,
        action: "PAYMENT_SUCCEEDED",
        entity: "Payment",
        entityId: payment.id,
        metadata: {
          provider: payment.provider,
          billId: payment.billId,
          amount: Number(payment.amount),
          transactionId: result.transactionId,
        },
      },
      tx,
    );
    return tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
  });

  if (updated) return { payment: updated, alreadyProcessed: false };
  return {
    payment: await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } }),
    alreadyProcessed: true,
  };
};

const closePending = async (gatewayRef: string, status: PaymentStatus, raw?: unknown) => {
  const { count } = await prisma.payment.updateMany({
    where: { gatewayRef, status: "PENDING" },
    data: { status, gatewayResponse: raw ? (raw as Prisma.InputJsonValue) : undefined },
  });
  return count;
};

// =====================================================================================
// Step 1 — initiate (both gateways)
// =====================================================================================

/** We never trust an amount from the client: it is read from OUR database. */
const initiate = async (userId: string, billId: string, provider: PaymentProvider) => {
  const bill = await prisma.bill.findFirst({
    where: { id: billId, isDeleted: false, customer: { userId } },
    include: {
      customer: {
        select: { meterNumber: true, user: { select: { email: true, phone: true } } },
      },
    },
  });
  if (!bill) throw new AppError(httpStatus.NOT_FOUND, "Bill not found");
  if (bill.status === "PAID") {
    throw new AppError(httpStatus.BAD_REQUEST, "This bill is already paid");
  }

  // Only one live checkout per bill: close older pending attempts first
  const pending = await prisma.payment.findMany({ where: { billId, status: "PENDING" } });
  for (const p of pending) {
    if (p.provider === "STRIPE" && config.stripe.secret_key) {
      await getStripe()
        .checkout.sessions.expire(p.gatewayRef)
        .catch(() => undefined);
    }
    await prisma.payment.update({ where: { id: p.id }, data: { status: "CANCELLED" } });
  }

  const amount = Number(bill.amount);
  let gatewayRef: string;
  let checkoutUrl: string | null;

  if (provider === "BKASH") {
    const created = await bkash.createPayment({
      amount,
      // Unique per attempt; bKash shows it to the customer and in the merchant portal
      invoice: `LS-${bill.billingMonth}-${bill.id.slice(0, 8)}-${Date.now().toString(36)}`,
      payerReference: bill.customer.user.phone ?? bill.customer.meterNumber,
      callbackURL: `${config.backend_url}/api/v1/payments/bkash/callback`,
    });
    gatewayRef = created.paymentID;
    checkoutUrl = created.bkashURL;
  } else {
    const session = await getStripe().checkout.sessions.create({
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
      success_url: `${config.backend_url}/api/v1/payments/verify?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${config.backend_url}/api/v1/payments/cancel?session_id={CHECKOUT_SESSION_ID}`,
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    });
    gatewayRef = session.id;
    checkoutUrl = session.url;
  }

  const payment = await prisma.payment.create({
    data: {
      billId: bill.id,
      userId,
      amount,
      provider,
      currency: provider === "BKASH" ? "BDT" : config.stripe.currency.toUpperCase(),
      gatewayRef,
    },
  });
  await writeAudit({
    actorId: userId,
    action: "PAYMENT_INITIATED",
    entity: "Payment",
    entityId: payment.id,
    metadata: { provider, gatewayRef, amount },
  });

  return { paymentId: payment.id, provider, checkoutUrl, gatewayRef, amount };
};

// =====================================================================================
// bKash: callback → execute → (query fallback) → settle
// =====================================================================================

/** Finish a bKash payment from an execute/query result. */
const settleBkash = (payment: Payment, result: BkashPaymentResult) =>
  settle(payment, {
    transactionId: result.trxID,
    paidAmount: Number(result.amount),
    raw: result,
  });

/**
 * bKash redirects the customer's browser to
 *   /payments/bkash/callback?paymentID=…&status=success|failure|cancel
 * The `status` in the URL is only a hint — anyone can type that URL — so on "success"
 * we call EXECUTE (server → bKash), and only bKash's answer decides whether it's paid.
 */
const bkashCallback = async (paymentID: string, status: string) => {
  const payment = await prisma.payment.findUnique({ where: { gatewayRef: paymentID } });
  if (!payment || payment.provider !== "BKASH") {
    throw new AppError(httpStatus.NOT_FOUND, "Payment not found");
  }
  // A repeated callback (refresh, back button) must not change a finished payment
  if (payment.status !== "PENDING") {
    return { status: payment.status, alreadyProcessed: true, paymentId: payment.id };
  }

  if (status !== "success") {
    const newStatus = status === "cancel" ? "CANCELLED" : "FAILED";
    await closePending(paymentID, newStatus, { callbackStatus: status });
    return { status: newStatus, paymentId: payment.id, billId: payment.billId };
  }

  let result = await bkash.executePayment(paymentID);

  // Execute can fail even though the money moved (timeout, or "already executed" code 2117/2062).
  // bKash's rule: when unsure, QUERY the payment and trust its transactionStatus.
  if (result.statusCode !== "0000" || !result.transactionStatus) {
    result = await bkash.queryPayment(paymentID);
  }

  if (result.transactionStatus === "Completed") {
    const { payment: settled, alreadyProcessed } = await settleBkash(payment, result);
    return {
      status: settled.status,
      alreadyProcessed,
      paymentId: settled.id,
      billId: settled.billId,
      trxID: result.trxID,
    };
  }

  await closePending(paymentID, "FAILED", result);
  return {
    status: "FAILED",
    paymentId: payment.id,
    billId: payment.billId,
    reason: result.statusMessage,
  };
};

// =====================================================================================
// Stripe: webhook + redirect
// =====================================================================================

const settleStripe = async (session: TStripeSessionLike) => {
  if (session.payment_status !== "paid") {
    throw new AppError(httpStatus.BAD_REQUEST, "Payment has not been completed");
  }
  const payment = await prisma.payment.findUnique({ where: { gatewayRef: session.id } });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found for this session");
  return settle(payment, {
    transactionId:
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id,
    paidAmount: (session.amount_total ?? 0) / 100,
    raw: session,
  });
};

/** Signature verification is pure crypto (HMAC with the webhook secret) and needs no API key. */
const getStripeForWebhook = () =>
  config.stripe.secret_key ? getStripe() : new StripeSDK("sk_test_signature_check_only");

/** Stripe calls us. The signature proves the request really came from Stripe. */
const handleStripeWebhook = async (rawBody: Buffer, signature: string | undefined) => {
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
      if (session.payment_status === "paid") await settleStripe(session);
      break;
    }
    case "checkout.session.async_payment_failed":
      await closePending(event.data.object.id, "FAILED");
      break;
    case "checkout.session.expired":
      await closePending(event.data.object.id, "CANCELLED");
      break;
    default:
      break; // acknowledge events we don't use, otherwise Stripe keeps retrying them
  }
  return { received: true, type: event.type };
};

/** The browser lands here after paying on Stripe. We ask Stripe directly. */
const stripeVerify = async (sessionId: string) => {
  const session = await getStripe().checkout.sessions.retrieve(sessionId);
  if (session.payment_status !== "paid") {
    return { status: "PENDING", message: "Payment not completed yet", sessionId };
  }
  const { payment, alreadyProcessed } = await settleStripe(session);
  return {
    status: payment.status,
    alreadyProcessed,
    paymentId: payment.id,
    billId: payment.billId,
  };
};

const stripeCancel = async (sessionId: string) => {
  await getStripe()
    .checkout.sessions.expire(sessionId)
    .catch(() => undefined);
  return { cancelled: (await closePending(sessionId, "CANCELLED")) > 0 };
};

// =====================================================================================
// Reads + manual verification
// =====================================================================================

const scopeFor = (actor: TActor): Prisma.PaymentWhereInput =>
  actor.role === "ADMIN" ? {} : { userId: actor.userId };

/**
 * Re-checks a PENDING payment with its gateway. Rescues payments whose callback never
 * arrived (customer closed the tab, network drop) — the "backend verification" step.
 */
const verifyWithGateway = async (actor: TActor, id: string) => {
  const payment = await prisma.payment.findFirst({ where: { AND: [{ id }, scopeFor(actor)] } });
  if (!payment) throw new AppError(httpStatus.NOT_FOUND, "Payment not found");
  if (payment.status !== "PENDING") {
    return { status: payment.status, changed: false, paymentId: payment.id };
  }

  if (payment.provider === "BKASH") {
    const result = await bkash.queryPayment(payment.gatewayRef);
    if (result.transactionStatus === "Completed") {
      const { payment: settled } = await settleBkash(payment, result);
      return { status: settled.status, changed: true, paymentId: payment.id, trxID: result.trxID };
    }
    return {
      status: payment.status,
      changed: false,
      paymentId: payment.id,
      gatewayStatus: result.transactionStatus,
    };
  }

  const result = await stripeVerify(payment.gatewayRef);
  return { ...result, changed: result.status === "PAID", paymentId: payment.id };
};

const getAll = async (actor: TActor, query: Record<string, unknown>) => {
  const { page, limit, skip, orderBy } = getPagination(query, ["createdAt", "amount", "paidAt"]);
  const andConditions: Prisma.PaymentWhereInput[] = [scopeFor(actor)];
  if (typeof query.status === "string") {
    andConditions.push({ status: query.status as PaymentStatus });
  }
  if (typeof query.provider === "string") {
    andConditions.push({ provider: query.provider as PaymentProvider });
  }
  if (typeof query.billId === "string") andConditions.push({ billId: query.billId });
  const where: Prisma.PaymentWhereInput = { AND: andConditions };

  const [data, total] = await prisma.$transaction([
    prisma.payment.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      omit: { gatewayResponse: true },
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
    // Raw gateway payloads are for admins only
    omit: actor.role === "ADMIN" ? undefined : { gatewayResponse: true },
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
  bkashCallback,
  handleStripeWebhook,
  stripeVerify,
  stripeCancel,
  verifyWithGateway,
  getAll,
  getById,
};
