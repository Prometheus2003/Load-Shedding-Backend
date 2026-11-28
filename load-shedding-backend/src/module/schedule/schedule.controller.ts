import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { ScheduleServices } from "./schedule.service.js";

const create = catchAsync(async (req, res) => {
  const result = await ScheduleServices.create(req.user!.userId, req.body);
  sendResponse(res, { statusCode: httpStatus.CREATED, message: "Schedule created", data: result });
});

const generate = catchAsync(async (req, res) => {
  const result = await ScheduleServices.generate(req.user!.userId, req.body);
  sendResponse(res, {
    statusCode: result.saved ? httpStatus.CREATED : httpStatus.OK,
    message: result.saved ? "Schedules generated" : "Schedule plan preview (not saved)",
    data: result,
  });
});

const getAll = catchAsync(async (req, res) => {
  const { data, meta } = await ScheduleServices.getAll(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Schedules retrieved", data, meta });
});

const getByArea = catchAsync(async (req, res) => {
  const result = await ScheduleServices.getByArea(req.params.areaId as string);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: "Area schedule retrieved",
    data: result,
  });
});

const getMyArea = catchAsync(async (req, res) => {
  const result = await ScheduleServices.getMyArea(req.user!.userId);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Your area schedule", data: result });
});

const getById = catchAsync(async (req, res) => {
  const result = await ScheduleServices.getById(req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Schedule retrieved", data: result });
});

const reschedule = catchAsync(async (req, res) => {
  const result = await ScheduleServices.reschedule(
    req.user!.userId,
    req.params.id as string,
    req.body,
  );
  sendResponse(res, { statusCode: httpStatus.OK, message: "Schedule updated", data: result });
});

const cancel = catchAsync(async (req, res) => {
  const result = await ScheduleServices.cancel(
    req.user!.userId,
    req.params.id as string,
    req.body?.reason,
  );
  sendResponse(res, { statusCode: httpStatus.OK, message: "Schedule cancelled", data: result });
});

const softDelete = catchAsync(async (req, res) => {
  const result = await ScheduleServices.softDelete(req.user!.userId, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Schedule deleted", data: result });
});

export const ScheduleController = {
  create,
  generate,
  getAll,
  getByArea,
  getMyArea,
  getById,
  reschedule,
  cancel,
  softDelete,
};
