import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { SubstationServices } from "./substation.service.js";

const create = catchAsync(async (req, res) => {
  const result = await SubstationServices.create(req.user!.userId, req.body);
  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    message: "Substation created",
    data: result,
  });
});

const getAll = catchAsync(async (req, res) => {
  const { data, meta } = await SubstationServices.getAll(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Substations retrieved", data, meta });
});

const getById = catchAsync(async (req, res) => {
  const result = await SubstationServices.getById(req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Substation retrieved", data: result });
});

const update = catchAsync(async (req, res) => {
  const result = await SubstationServices.update(
    req.user!.userId,
    req.params.id as string,
    req.body,
  );
  sendResponse(res, { statusCode: httpStatus.OK, message: "Substation updated", data: result });
});

const softDelete = catchAsync(async (req, res) => {
  const result = await SubstationServices.softDelete(req.user!.userId, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Substation deleted", data: result });
});

export const SubstationController = { create, getAll, getById, update, softDelete };
