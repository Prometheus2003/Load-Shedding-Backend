import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { BillController } from "./bill.controller.js";
import { BillValidation as V } from "./bill.validation.js";

const router = Router();

router.get("/payment/success", BillController.paymentSuccess);
router.get("/payment/cancel", BillController.paymentCancel);

router.post("/", auth("ADMIN"), validateRequest(V.create), BillController.create);
router.post("/:id/pay", auth("CUSTOMER"), BillController.payBill);
router.get("/", auth("ADMIN", "CUSTOMER"), BillController.getAll);
router.get("/:id", auth("ADMIN", "CUSTOMER"), BillController.getById);
router.delete("/:id", auth("ADMIN"), BillController.softDelete);

export const BillRoutes = router;
