import { Router } from "express";
import { auth } from "../../middleware/auth.js";
import { validateRequest } from "../../middleware/validateRequest.js";
import { PaymentController } from "./payment.controller.js";
import { PaymentValidation as V } from "./payment.validation.js";

const router = Router();

// Paying a bill: POST /bills/:id/pay → Stripe Checkout → POST /payments/webhook & GET /bills/payment/success
// Note: POST /api/v1/payments/webhook is mounted directly in app.ts with express.raw() before express.json().

router.get("/my-payments", auth("CUSTOMER"), PaymentController.getMyPayments);
router.get("/all-payments", auth("ADMIN"), PaymentController.getAllPayments);
router.get("/:paymentId", auth("CUSTOMER", "ADMIN"), PaymentController.getSinglePayment);
router.post("/:paymentId/verify", auth("CUSTOMER", "ADMIN"), PaymentController.verifyPayment);
router.post(
  "/:paymentId/refund",
  auth("ADMIN"),
  validateRequest(V.refund),
  PaymentController.refundPayment,
);

export const PaymentRoutes = router;
