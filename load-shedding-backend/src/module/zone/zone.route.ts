import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { ZoneController } from "./zone.controller.js";
import { ZoneValidation as V } from "./zone.validation.js";

const router = Router();

// Public read: anyone (even before registering) can browse the grid to pick their area
router.get("/", ZoneController.getAll);
router.get("/hierarchy", ZoneController.getHierarchy); // must be before "/:id"
router.get("/:id", ZoneController.getById);

router.post("/", auth("ADMIN"), validateRequest(V.create), ZoneController.create);
router.patch("/:id", auth("ADMIN"), validateRequest(V.update), ZoneController.update);
router.delete("/:id", auth("ADMIN"), ZoneController.softDelete);

export const ZoneRoutes = router;
