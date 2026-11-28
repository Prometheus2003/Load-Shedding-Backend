import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AdminServices } from "./admin.service.js";

const getUsers = catchAsync(async (req, res) => {
  const { data, meta } = await AdminServices.getUsers(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Users retrieved", data, meta });
});

const getUserById = catchAsync(async (req, res) => {
  const result = await AdminServices.getUserById(req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "User retrieved", data: result });
});

const updateUserStatus = catchAsync(async (req, res) => {
  const result = await AdminServices.updateUserStatus(
    req.user!.userId,
    req.params.id as string,
    req.body,
  );
  sendResponse(res, { statusCode: httpStatus.OK, message: "User status updated", data: result });
});

const softDeleteUser = catchAsync(async (req, res) => {
  const result = await AdminServices.softDeleteUser(req.user!.userId, req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, message: "User deleted", data: result });
});

const createTechnician = catchAsync(async (req, res) => {
  const result = await AdminServices.createTechnician(req.user!.userId, req.body);
  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    message: "Technician created",
    data: result,
  });
});

const getDashboardStats = catchAsync(async (_req, res) => {
  const result = await AdminServices.getDashboardStats();
  sendResponse(res, { statusCode: httpStatus.OK, message: "Dashboard stats", data: result });
});

const getAuditLogs = catchAsync(async (req, res) => {
  const { data, meta } = await AdminServices.getAuditLogs(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Audit logs retrieved", data, meta });
});

export const AdminController = {
  getUsers,
  getUserById,
  updateUserStatus,
  softDeleteUser,
  createTechnician,
  getDashboardStats,
  getAuditLogs,
};
