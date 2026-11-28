import type { z } from "zod";
import type { FeederValidation } from "./feeder.validation.js";

export type TCreateFeeder = z.infer<typeof FeederValidation.create>;
export type TUpdateFeeder = z.infer<typeof FeederValidation.update>;
