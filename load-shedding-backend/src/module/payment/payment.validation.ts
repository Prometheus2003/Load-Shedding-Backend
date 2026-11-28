import { z } from "zod";

const initiate = z.object({ billId: z.uuid("Invalid bill id") });

export const PaymentValidation = { initiate };
