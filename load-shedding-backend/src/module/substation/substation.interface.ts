import type { z } from "zod";
import type { SubstationValidation } from "./substation.validation.js";

export type TCreateSubstation = z.infer<typeof SubstationValidation.create>;
export type TUpdateSubstation = z.infer<typeof SubstationValidation.update>;
