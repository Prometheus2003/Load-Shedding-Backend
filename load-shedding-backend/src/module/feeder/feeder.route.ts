import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { FeederController } from "./feeder.controller.js";
import { FeederValidation as V } from "./feeder.validation.js";

const router = Router();

router.get("/", auth("ADMIN", "TECHNICIAN"), FeederController.getAll);
router.get("/:id", auth("ADMIN", "TECHNICIAN"), FeederController.getById);
router.post("/", auth("ADMIN"), validateRequest(V.create), FeederController.create);
router.patch("/:id", auth("ADMIN"), validateRequest(V.update), FeederController.update);
router.delete("/:id", auth("ADMIN"), FeederController.softDelete);

export const FeederRoutes = router;
