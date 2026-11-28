import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { FeederServices } from "./feeder.service.js";

const create = catchAsync(async (req, res) => {
  const result = await FeederServices.create(req.user!.userId, req.body);
  sendResponse(res, { statusCode: httpStatus.CREATED, message: "Feeder created", data: result });
});

const getAll = catchAsync(async (req, res) => {
  const { data, meta } = await FeederServices.getAll(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Feeders retrieved", data, meta });
});

const getById = catchAsync(async (req, res) => {
  const result = await FeederServices.getById(req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Feeder retrieved", data: result });
});

const update = catchAsync(async (req, res) => {
  const result = await FeederServices.update(req.user!.userId, req.params.id as string, req.body);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Feeder updated", data: result });
});

const softDelete = catchAsync(async (req, res) => {
  const result = await FeederServices.softDelete(req.user!.userId, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Feeder deleted", data: result });
});

export const FeederController = { create, getAll, getById, update, softDelete };
