import type { z } from "zod";
import type { AreaValidation } from "./area.validation.js";

export type TCreateArea = z.infer<typeof AreaValidation.create>;
export type TUpdateArea = z.infer<typeof AreaValidation.update>;
