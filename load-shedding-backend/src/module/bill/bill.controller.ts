import httpStatus from "http-status";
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

export const BillController = { create, getAll, getById, softDelete };
