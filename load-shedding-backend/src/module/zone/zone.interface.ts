import type { z } from "zod";
import type { ZoneValidation } from "./zone.validation.js";

export type TCreateZone = z.infer<typeof ZoneValidation.create>;
export type TUpdateZone = z.infer<typeof ZoneValidation.update>;
