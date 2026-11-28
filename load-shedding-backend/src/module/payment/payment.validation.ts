import { z } from "zod";

const initiate = z.object({
  billId: z.uuid("Invalid bill id"),
  // bKash is the default gateway; Stripe stays available for card payments
  provider: z.enum(["BKASH", "STRIPE"], "provider must be BKASH or STRIPE").default("BKASH"),
});

export const PaymentValidation = { initiate };
