import { Router } from "express";
import { upload } from "../../lib/multer.js";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { UserController } from "./user.controller.js";
import { UserValidation as V } from "./user.validation.js";

const router = Router();

router.get("/me", auth(), UserController.getMe);

// multipart/form-data: optional file field "avatar" + optional text field "data" (JSON string)
router.patch(
  "/me",
  auth(),
  upload.single("avatar"),
  validateRequest(V.updateMe),
  UserController.updateMe,
);

router.post(
  "/me/customer-profile",
  auth("CUSTOMER"),
  validateRequest(V.completeCustomerProfile),
  UserController.completeCustomerProfile,
);

router.patch(
  "/me/availability",
  auth("TECHNICIAN"),
  validateRequest(V.availability),
  UserController.setAvailability,
);

export const UserRoutes = router;
