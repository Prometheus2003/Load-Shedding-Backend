import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { OutageServices } from "./outage.service.js";

const create = catchAsync(async (req, res) => {
  const result = await OutageServices.create(req.user!.userId, req.body, req.file);
  sendResponse(res, { statusCode: httpStatus.CREATED, message: "Outage reported", data: result });
});

const getAll = catchAsync(async (req, res) => {
  const { data, meta } = await OutageServices.getAll(req.user!, req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Outage reports retrieved", data, meta });
});

const getById = catchAsync(async (req, res) => {
  const result = await OutageServices.getById(req.user!, req.params.id as string);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: "Outage report retrieved",
    data: result,
  });
});

const assign = catchAsync(async (req, res) => {
  const result = await OutageServices.assign(
    req.user!.userId,
    req.params.id as string,
    req.body.technicianId,
  );
  sendResponse(res, { statusCode: httpStatus.OK, message: "Technician assigned", data: result });
});

const updateStatus = catchAsync(async (req, res) => {
  const result = await OutageServices.updateStatus(
    req.user!.userId,
    req.params.id as string,
    req.body,
  );
  sendResponse(res, { statusCode: httpStatus.OK, message: "Outage status updated", data: result });
});

const cancel = catchAsync(async (req, res) => {
  const result = await OutageServices.cancel(
    req.user!.userId,
    req.params.id as string,
    req.body.note,
  );
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: "Outage report cancelled",
    data: result,
  });
});

const reject = catchAsync(async (req, res) => {
  const result = await OutageServices.reject(
    req.user!.userId,
    req.params.id as string,
    req.body.note,
  );
  sendResponse(res, { statusCode: httpStatus.OK, message: "Outage report rejected", data: result });
});

const softDelete = catchAsync(async (req, res) => {
  const result = await OutageServices.softDelete(req.user!.userId, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Outage report deleted", data: result });
});

export const OutageController = {
  create,
  getAll,
  getById,
  assign,
  updateStatus,
  cancel,
  reject,
  softDelete,
};
