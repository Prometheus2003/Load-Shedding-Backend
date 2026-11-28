import httpStatus from "http-status";
import { AppError } from "../../utils/AppError.js";
import { clearAuthCookies, setAuthCookies } from "../../utils/authCookies.js";
import { catchAsync } from "../../utils/catchAsync.js";
import { sendResponse } from "../../utils/sendResponse.js";
import { AuthServices } from "./auth.service.js";

// Controllers stay thin: read the request → call the service → send the response.

const register = catchAsync(async (req, res) => {
  const result = await AuthServices.register(req.body);
  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    message: "Registration successful. A 6-digit verification code was sent to your email.",
    data: result,
  });
});

const verifyEmail = catchAsync(async (req, res) => {
  const result = await AuthServices.verifyEmail(req.body.email, req.body.otp);
  setAuthCookies(res, result.accessToken, result.refreshToken);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Email verified", data: result });
});

const resendOtp = catchAsync(async (req, res) => {
  await AuthServices.resendOtp(req.body.email);
  sendResponse(res, { statusCode: httpStatus.OK, message: "A new code was sent to your email" });
});

const login = catchAsync(async (req, res) => {
  const result = await AuthServices.login(req.body);
  setAuthCookies(res, result.accessToken, result.refreshToken);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Logged in successfully", data: result });
});

const refreshToken = catchAsync(async (req, res) => {
  // Accept the token from the httpOnly cookie (browsers) or the body (Postman / mobile)
  const result = await AuthServices.refreshToken(
    req.cookies?.refreshToken ?? req.body?.refreshToken,
  );
  setAuthCookies(res, result.accessToken, result.refreshToken);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Token refreshed", data: result });
});

const logout = catchAsync(async (_req, res) => {
  clearAuthCookies(res);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Logged out" });
});

const changePassword = catchAsync(async (req, res) => {
  await AuthServices.changePassword(req.user!.userId, req.body);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Password changed" });
});

const forgotPassword = catchAsync(async (req, res) => {
  await AuthServices.forgotPassword(req.body.email);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    message: "If that email is registered, a reset code has been sent",
  });
});

const resetPassword = catchAsync(async (req, res) => {
  await AuthServices.resetPassword(req.body);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Password reset. You can log in now." });
});

const googleRedirect = catchAsync(async (_req, res) => {
  res.redirect(await AuthServices.getGoogleAuthUrl());
});

const googleCallback = catchAsync(async (req, res) => {
  const { code, state, error } = req.query;
  if (error) throw new AppError(httpStatus.UNAUTHORIZED, `Google login cancelled: ${error}`);
  if (typeof code !== "string" || typeof state !== "string") {
    throw new AppError(httpStatus.BAD_REQUEST, "Missing code or state");
  }
  const result = await AuthServices.handleGoogleCallback(code, state);
  setAuthCookies(res, result.accessToken, result.refreshToken);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Logged in with Google", data: result });
});

const googleIdToken = catchAsync(async (req, res) => {
  const result = await AuthServices.loginWithGoogleIdToken(req.body.idToken);
  setAuthCookies(res, result.accessToken, result.refreshToken);
  sendResponse(res, { statusCode: httpStatus.OK, message: "Logged in with Google", data: result });
});

export const AuthController = {
  register,
  verifyEmail,
  resendOtp,
  login,
  refreshToken,
  logout,
  changePassword,
  forgotPassword,
  resetPassword,
  googleRedirect,
  googleCallback,
  googleIdToken,
};
