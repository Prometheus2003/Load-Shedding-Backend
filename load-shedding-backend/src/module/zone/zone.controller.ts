import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { ZoneServices } from "./zone.service.js";

const create = catchAsync(async (req, res) => {
  const result = await ZoneServices.create(req.user!.userId, req.body);
  sendResponse(res, { statusCode: httpStatus.CREATED, message: "Zone created", data: result });
});

const getAll = catchAsync(async (req, res) => {
  const { data, meta } = await ZoneServices.getAll(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Zones retrieved", data, meta });
});

const getHierarchy = catchAsync(async (_req, res) => {
  const result = await ZoneServices.getHierarchy();
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: "Grid hierarchy retrieved",
    data: result,
  });
});

const getById = catchAsync(async (req, res) => {
  const result = await ZoneServices.getById(req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Zone retrieved", data: result });
});

const update = catchAsync(async (req, res) => {
  const result = await ZoneServices.update(req.user!.userId, req.params.id as string, req.body);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Zone updated", data: result });
});

const softDelete = catchAsync(async (req, res) => {
  const result = await ZoneServices.softDelete(req.user!.userId, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Zone deleted", data: result });
});

export const ZoneController = { create, getAll, getHierarchy, getById, update, softDelete };
