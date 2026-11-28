import { z } from "zod";

const refund = z.object({
  reason: z.string("A refund reason is required").trim().min(5).max(255),
  // Omit for a full refund
  amount: z.number().positive().optional(),
});

export const PaymentValidation = { refund };
