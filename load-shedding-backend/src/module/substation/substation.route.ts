import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { SubstationController } from "./substation.controller.js";
import { SubstationValidation as V } from "./substation.validation.js";

const router = Router();

router.get("/", auth("ADMIN", "TECHNICIAN"), SubstationController.getAll);
router.get("/:id", auth("ADMIN", "TECHNICIAN"), SubstationController.getById);
router.post("/", auth("ADMIN"), validateRequest(V.create), SubstationController.create);
router.patch("/:id", auth("ADMIN"), validateRequest(V.update), SubstationController.update);
router.delete("/:id", auth("ADMIN"), SubstationController.softDelete);

export const SubstationRoutes = router;
