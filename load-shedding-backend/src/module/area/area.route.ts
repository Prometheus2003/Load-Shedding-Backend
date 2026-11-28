import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { AreaController } from "./area.controller.js";
import { AreaValidation as V } from "./area.validation.js";

const router = Router();

// Public: customers pick their area when registering
router.get("/", AreaController.getAll);
router.get("/:id", AreaController.getById);

router.post("/", auth("ADMIN"), validateRequest(V.create), AreaController.create);
router.patch("/:id", auth("ADMIN"), validateRequest(V.update), AreaController.update);
router.delete("/:id", auth("ADMIN"), AreaController.softDelete);

export const AreaRoutes = router;
