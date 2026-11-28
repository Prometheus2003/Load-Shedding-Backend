import httpStatus from "http-status";
import { AppError } from "../../utils/AppError.js";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { PaymentServices } from "./payment.service.js";

const initiate = catchAsync(async (req, res) => {
  const result = await PaymentServices.initiate(
    req.user!.userId,
    req.body.billId,
    req.body.provider,
  );
  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    message: `${result.provider} checkout created. Open checkoutUrl to pay.`,
    data: result,
  });
});

/** bKash → customer's browser → here. */
const bkashCallback = catchAsync(async (req, res) => {
  const { paymentID, status } = req.query;
  if (typeof paymentID !== "string" || typeof status !== "string") {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      "paymentID and status query parameters are required",
    );
  }
  const result = await PaymentServices.bkashCallback(paymentID, status);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message:
      result.status === "PAID"
        ? "Payment successful"
        : result.status === "CANCELLED"
          ? "Payment cancelled"
          : "Payment failed",
    data: result,
  });
});

/** Stripe → us (server to server). Must answer 2xx quickly. req.body is a raw Buffer here. */
const stripeWebhook = catchAsync(async (req, res) => {
  const result = await PaymentServices.handleStripeWebhook(
    req.body as Buffer,
    req.headers["stripe-signature"] as string | undefined,
  );
  res.status(httpStatus.OK).json({ success: true, message: "Webhook received", data: result });
});

const sessionIdFrom = (value: unknown) => {
  if (typeof value !== "string" || !value.startsWith("cs_")) {
    throw new AppError(httpStatus.BAD_REQUEST, "Valid session_id query parameter is required");
  }
  return value;
};

const stripeVerify = catchAsync(async (req, res) => {
  const result = await PaymentServices.stripeVerify(sessionIdFrom(req.query.session_id));
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: result.status === "PAID" ? "Payment successful" : "Payment pending",
    data: result,
  });
});

const stripeCancel = catchAsync(async (req, res) => {
  const result = await PaymentServices.stripeCancel(sessionIdFrom(req.query.session_id));
  sendResponse(res, { statusCode: httpStatus.OK, message: "Payment cancelled", data: result });
});

const verifyWithGateway = catchAsync(async (req, res) => {
  const result = await PaymentServices.verifyWithGateway(req.user!, req.params.id as string);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: result.changed ? "Payment confirmed by the gateway" : "Payment status unchanged",
    data: result,
  });
});

const getAll = catchAsync(async (req, res) => {
  const { data, meta } = await PaymentServices.getAll(req.user!, req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Payments retrieved", data, meta });
});

const getById = catchAsync(async (req, res) => {
  const result = await PaymentServices.getById(req.user!, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Payment retrieved", data: result });
});

export const PaymentController = {
  initiate,
  bkashCallback,
  stripeWebhook,
  stripeVerify,
  stripeCancel,
  verifyWithGateway,
  getAll,
  getById,
};
