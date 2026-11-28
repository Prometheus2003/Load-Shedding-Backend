import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { authLimiter } from "../../middleware/rateLimiter.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { AuthController } from "./auth.controller.js";
import { AuthValidation as V } from "./auth.validation.js";

const router = Router();

router.post("/register", authLimiter, validateRequest(V.register), AuthController.register);
router.post(
  "/verify-email",
  authLimiter,
  validateRequest(V.verifyEmail),
  AuthController.verifyEmail,
);
router.post("/resend-otp", authLimiter, validateRequest(V.emailOnly), AuthController.resendOtp);
router.post("/login", authLimiter, validateRequest(V.login), AuthController.login);
router.post("/refresh-token", validateRequest(V.refreshToken), AuthController.refreshToken);
router.post("/logout", AuthController.logout);
router.patch(
  "/change-password",
  auth(),
  validateRequest(V.changePassword),
  AuthController.changePassword,
);
router.post(
  "/forgot-password",
  authLimiter,
  validateRequest(V.emailOnly),
  AuthController.forgotPassword,
);
router.post(
  "/reset-password",
  authLimiter,
  validateRequest(V.resetPassword),
  AuthController.resetPassword,
);

// Google (GCP) OAuth: browser flow + id-token flow for SPAs/mobile apps
router.get("/google", AuthController.googleRedirect);
router.get("/google/callback", AuthController.googleCallback);
router.post("/google", authLimiter, validateRequest(V.googleIdToken), AuthController.googleIdToken);

export const AuthRoutes = router;
