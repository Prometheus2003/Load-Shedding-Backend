import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { BillController } from "./bill.controller.js";
import { BillValidation as V } from "./bill.validation.js";

const router = Router();

router.post("/", auth("ADMIN"), validateRequest(V.create), BillController.create);
router.get("/", auth("ADMIN", "CUSTOMER"), BillController.getAll); // customers see only theirs
router.get("/:id", auth("ADMIN", "CUSTOMER"), BillController.getById);
router.delete("/:id", auth("ADMIN"), BillController.softDelete);

export const BillRoutes = router;
