import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { NotificationController } from "./notification.controller.js";

const router = Router();

router.get("/", auth(), NotificationController.getMine);
router.patch("/read-all", auth(), NotificationController.markAllRead);
router.patch("/:id/read", auth(), NotificationController.markRead);

export const NotificationRoutes = router;
