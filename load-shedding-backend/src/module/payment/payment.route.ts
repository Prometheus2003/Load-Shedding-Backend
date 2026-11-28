import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { PaymentController } from "./payment.controller.js";
import { PaymentValidation as V } from "./payment.validation.js";

const router = Router();

// NOTE: POST /payments/webhook is mounted in app.ts with express.raw(), before express.json()

router.post("/initiate", auth("CUSTOMER"), validateRequest(V.initiate), PaymentController.initiate);
// Stripe redirects the browser here (no Bearer token in a redirect) — we verify with Stripe's API
router.get("/verify", PaymentController.verify);
router.get("/cancel", PaymentController.cancel);

router.get("/", auth("ADMIN", "CUSTOMER"), PaymentController.getAll);
router.get("/:id", auth("ADMIN", "CUSTOMER"), PaymentController.getById);

export const PaymentRoutes = router;
