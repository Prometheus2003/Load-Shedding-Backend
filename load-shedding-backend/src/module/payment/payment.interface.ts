import type { z } from "zod";
import type { PaymentValidation } from "./payment.validation.js";

export type TRefundPayload = z.infer<typeof PaymentValidation.refund>;
