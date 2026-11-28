import type { z } from "zod";
import type { PaymentValidation } from "./payment.validation.js";

export type TInitiatePayment = z.infer<typeof PaymentValidation.initiate>;

/** The fields of a Stripe Checkout Session we rely on (works for both webhook and API results). */
export interface TStripeSessionLike {
  id: string;
  payment_status: string;
  amount_total: number | null;
  currency: string | null;
  payment_intent: string | { id: string } | null;
}
