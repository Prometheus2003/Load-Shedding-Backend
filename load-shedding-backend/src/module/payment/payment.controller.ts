import httpStatus from "http-status";
import { AppError } from "../../utils/AppError.js";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { PaymentServices } from "./payment.service.js";

const initiate = catchAsync(async (req, res) => {
  const result = await PaymentServices.initiate(req.user!.userId, req.body.billId);
  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    message: "Checkout session created. Open checkoutUrl to pay.",
    data: result,
  });
});

/** Stripe → us. Must answer 2xx quickly or Stripe retries. req.body is a raw Buffer here. */
const webhook = catchAsync(async (req, res) => {
  const result = await PaymentServices.handleWebhook(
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

const verify = catchAsync(async (req, res) => {
  const result = await PaymentServices.verify(sessionIdFrom(req.query.session_id));
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: result.status === "PAID" ? "Payment successful" : "Payment pending",
    data: result,
  });
});

const cancel = catchAsync(async (req, res) => {
  const result = await PaymentServices.cancel(sessionIdFrom(req.query.session_id));
  sendResponse(res, { statusCode: httpStatus.OK, message: "Payment cancelled", data: result });
});

const getAll = catchAsync(async (req, res) => {
  const { data, meta } = await PaymentServices.getAll(req.user!, req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Payments retrieved", data, meta });
});

const getById = catchAsync(async (req, res) => {
  const result = await PaymentServices.getById(req.user!, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Payment retrieved", data: result });
});

export const PaymentController = { initiate, webhook, verify, cancel, getAll, getById };
