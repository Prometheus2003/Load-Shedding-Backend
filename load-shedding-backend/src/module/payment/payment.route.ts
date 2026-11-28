import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { PaymentController } from "./payment.controller.js";
import { PaymentValidation as V } from "./payment.validation.js";

const router = Router();

// NOTE: POST /payments/webhook (Stripe) is mounted in app.ts with express.raw(), before express.json()

router.post("/initiate", auth("CUSTOMER"), validateRequest(V.initiate), PaymentController.initiate);

// Gateway redirects arrive from the customer's browser without a Bearer token,
// so they are public — the service confirms everything with the gateway server-to-server.
router.get("/bkash/callback", PaymentController.bkashCallback);
router.get("/verify", PaymentController.stripeVerify);
router.get("/cancel", PaymentController.stripeCancel);

router.get("/", auth("ADMIN", "CUSTOMER"), PaymentController.getAll);
router.get("/:id", auth("ADMIN", "CUSTOMER"), PaymentController.getById);
router.post("/:id/verify", auth("ADMIN", "CUSTOMER"), PaymentController.verifyWithGateway);

export const PaymentRoutes = router;
