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
    message: "Bill payment initiated. Open paymentUrl to pay with bKash.",
    data: result,
  });
});

/**
 * bKash redirects the customer's browser here. Like the reference we send the browser on to the
 * frontend; without a frontend (CLIENT_URL = BACKEND_URL) we show the JSON result instead.
 */
const paymentCallback = catchAsync(async (req, res) => {
  const { redirectUrl, ...result } = await BillServices.paymentCallback(req.query);
  if (config.client_url !== config.backend_url) return res.redirect(redirectUrl);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message:
      result.status === "PAID" ? "Payment successful" : `Payment ${result.status.toLowerCase()}`,
    data: result,
  });
});

export const BillController = { create, getAll, getById, softDelete, payBill, paymentCallback };
