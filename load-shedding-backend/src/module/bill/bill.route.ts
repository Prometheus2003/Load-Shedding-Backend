import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { BillController } from "./bill.controller.js";
import { BillValidation as V } from "./bill.validation.js";

const router = Router();

// Stripe browser return URLs (no Bearer token). Must be registered before "/:id".
router.get("/payment/success", BillController.paymentSuccess);
router.get("/payment/cancel", BillController.paymentCancel);

router.post("/", auth("ADMIN"), validateRequest(V.create), BillController.create);
router.post("/:id/pay", auth("CUSTOMER"), BillController.payBill);
router.get("/", auth("ADMIN", "CUSTOMER"), BillController.getAll); // customers see only theirs
router.get("/:id", auth("ADMIN", "CUSTOMER"), BillController.getById);
router.delete("/:id", auth("ADMIN"), BillController.softDelete);

export const BillRoutes = router;
