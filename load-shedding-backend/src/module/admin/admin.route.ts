import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { AdminController } from "./admin.controller.js";
import { AdminValidation as V } from "./admin.validation.js";

const router = Router();

// Every route in this file is admin-only, so apply the guard once for the whole router
router.use(auth("ADMIN"));

router.get("/dashboard-stats", AdminController.getDashboardStats);
router.get("/audit-logs", AdminController.getAuditLogs);
router.post("/technicians", validateRequest(V.createTechnician), AdminController.createTechnician);
router.get("/users", AdminController.getUsers);
router.get("/users/:id", AdminController.getUserById);
router.patch(
  "/users/:id/status",
  validateRequest(V.updateStatus),
  AdminController.updateUserStatus,
);
router.delete("/users/:id", AdminController.softDeleteUser);

export const AdminRoutes = router;
