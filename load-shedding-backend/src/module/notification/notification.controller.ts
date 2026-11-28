import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { NotificationServices } from "./notification.service.js";

const getMine = catchAsync(async (req, res) => {
  const { data, meta } = await NotificationServices.getMine(req.user!.userId, req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Notifications retrieved", data, meta });
});

const markRead = catchAsync(async (req, res) => {
  await NotificationServices.markRead(req.user!.userId, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Notification marked as read" });
});

const markAllRead = catchAsync(async (req, res) => {
  const result = await NotificationServices.markAllRead(req.user!.userId);
  sendResponse(res, { statusCode: httpStatus.OK, message: "All notifications read", data: result });
});

export const NotificationController = { getMine, markRead, markAllRead };
