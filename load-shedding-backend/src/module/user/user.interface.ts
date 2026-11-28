import type { z } from "zod";
import type { UserValidation } from "./user.validation.js";

export type TUpdateMePayload = z.infer<typeof UserValidation.updateMe>;
export type TCompleteCustomerProfile = z.infer<typeof UserValidation.completeCustomerProfile>;
