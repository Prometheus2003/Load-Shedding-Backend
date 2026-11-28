import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { UserServices } from "./user.service.js";

const getMe = catchAsync(async (req, res) => {
  const result = await UserServices.getMe(req.user!.userId);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Profile retrieved", data: result });
});

const updateMe = catchAsync(async (req, res) => {
  const result = await UserServices.updateMe(req.user!.userId, req.body, req.file);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Profile updated", data: result });
});

const completeCustomerProfile = catchAsync(async (req, res) => {
  const result = await UserServices.completeCustomerProfile(req.user!.userId, req.body);
  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    message: "Customer profile completed",
    data: result,
  });
});

const setAvailability = catchAsync(async (req, res) => {
  const result = await UserServices.setAvailability(req.user!.userId, req.body.isAvailable);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Availability updated", data: result });
});

export const UserController = { getMe, updateMe, completeCustomerProfile, setAvailability };
