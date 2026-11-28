import type { z } from "zod";
import type { AdminValidation } from "./admin.validation.js";

export type TUpdateUserStatus = z.infer<typeof AdminValidation.updateStatus>;
export type TCreateTechnician = z.infer<typeof AdminValidation.createTechnician>;
