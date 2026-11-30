import httpStatus from "http-status";
import { config } from "../../config/index.js";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { BillServices } from "./bill.service.js";

const create = catchAsync(async (req, res) => {
  const result = await BillServices.create(req.user!.userId, req.body);
  sendResponse(res, { statusCode: httpStatus.CREATED, message: "Bill created", data: result });
});

const getAll = catchAsync(async (req, res) => {
  const { data, meta } = await BillServices.getAll(req.user!, req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Bills retrieved", data, meta });
});

const getById = catchAsync(async (req, res) => {
  const result = await BillServices.getById(req.user!, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Bill retrieved", data: result });
});

const softDelete = catchAsync(async (req, res) => {
  const result = await BillServices.softDelete(req.user!.userId, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Bill deleted", data: result });
});

const payBill = catchAsync(async (req, res) => {
  const result = await BillServices.payBill(req.user!.userId, req.params.id as string);
  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    message: "Stripe Checkout session created. Open checkoutUrl to complete payment.",
    data: result,
  });
});

/**
 * Stripe redirects the customer's browser here after successful checkout.
 * If a separate frontend exists (CLIENT_URL !== BACKEND_URL), redirect there; otherwise return JSON.
 */
const paymentSuccess = catchAsync(async (req, res) => {
  const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : undefined;
  const { redirectUrl, ...result } = await BillServices.paymentSuccess(sessionId);
  if (config.client_url !== config.backend_url) return res.redirect(redirectUrl);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: result.status === "PAID" ? "Payment verified and completed" : "Payment not yet paid",
    data: result,
  });
});

const paymentCancel = catchAsync(async (req, res) => {
  const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : undefined;
  const { redirectUrl, ...result } = await BillServices.paymentCancel(sessionId);
  if (config.client_url !== config.backend_url) return res.redirect(redirectUrl);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: "Payment cancelled",
    data: result,
  });
});

export const BillController = {
  create,
  getAll,
  getById,
  softDelete,
  payBill,
  paymentSuccess,
  paymentCancel,
};
