import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { ScheduleController } from "./schedule.controller.js";
import { ScheduleValidation as V } from "./schedule.validation.js";

const router = Router();

// Fixed paths first, then "/:id" — otherwise Express would treat "my-area" as an id
router.get("/my-area", auth("CUSTOMER"), ScheduleController.getMyArea);
router.get("/area/:areaId", ScheduleController.getByArea); // public lookup
router.post("/generate", auth("ADMIN"), validateRequest(V.generate), ScheduleController.generate);

router.get("/", auth("ADMIN", "TECHNICIAN"), ScheduleController.getAll);
router.post("/", auth("ADMIN"), validateRequest(V.create), ScheduleController.create);
router.get("/:id", auth(), ScheduleController.getById);
router.patch("/:id", auth("ADMIN"), validateRequest(V.reschedule), ScheduleController.reschedule);
router.patch("/:id/cancel", auth("ADMIN"), validateRequest(V.cancel), ScheduleController.cancel);
router.delete("/:id", auth("ADMIN"), ScheduleController.softDelete);

export const ScheduleRoutes = router;
