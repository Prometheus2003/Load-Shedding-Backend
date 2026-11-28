import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AreaServices } from "./area.service.js";

const create = catchAsync(async (req, res) => {
  const result = await AreaServices.create(req.user!.userId, req.body);
  sendResponse(res, { statusCode: httpStatus.CREATED, message: "Area created", data: result });
});

const getAll = catchAsync(async (req, res) => {
  const { data, meta } = await AreaServices.getAll(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Areas retrieved", data, meta });
});

const getById = catchAsync(async (req, res) => {
  const result = await AreaServices.getById(req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Area retrieved", data: result });
});

const update = catchAsync(async (req, res) => {
  const result = await AreaServices.update(req.user!.userId, req.params.id as string, req.body);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Area updated", data: result });
});

const softDelete = catchAsync(async (req, res) => {
  const result = await AreaServices.softDelete(req.user!.userId, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Area deleted", data: result });
});

export const AreaController = { create, getAll, getById, update, softDelete };
