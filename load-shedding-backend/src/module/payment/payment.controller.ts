import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { PaymentServices } from "./payment.service.js";

const getMyPayments = catchAsync(async (req, res) => {
  const { data, meta } = await PaymentServices.getMyPayments(req.user!.userId, req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "My payments retrieved", data, meta });
});

const getAllPayments = catchAsync(async (req, res) => {
  const { data, meta } = await PaymentServices.getAllPayments(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "All payments retrieved", data, meta });
});

const getSinglePayment = catchAsync(async (req, res) => {
  const result = await PaymentServices.getSinglePayment(req.user!, req.params.paymentId as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Payment retrieved", data: result });
});

const handleWebhook = catchAsync(async (req, res) => {
  const sig = req.headers["stripe-signature"];
  const result = await PaymentServices.handleWebhook(
    req.body as Buffer,
    typeof sig === "string" ? sig : undefined,
  );
  sendResponse(res, { statusCode: httpStatus.OK, message: "Webhook processed", data: result });
});

const verifyPayment = catchAsync(async (req, res) => {
  const result = await PaymentServices.verifyPayment(req.user!, req.params.paymentId as string);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: result.changed ? "Payment confirmed by Stripe" : "Payment status unchanged",
    data: result,
  });
});

const refundPayment = catchAsync(async (req, res) => {
  const result = await PaymentServices.refundPayment(
    req.user!.userId,
    req.params.paymentId as string,
    req.body,
  );
  sendResponse(res, { statusCode: httpStatus.OK, message: "Payment refunded", data: result });
});

export const PaymentController = {
  getMyPayments,
  getAllPayments,
  getSinglePayment,
  handleWebhook,
  verifyPayment,
  refundPayment,
};
