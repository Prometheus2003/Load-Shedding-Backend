import type { z } from "zod";
import type { AuthValidation } from "./auth.validation.js";

// Types are inferred from the Zod schemas, so validation and types can never drift apart.
export type TRegisterPayload = z.infer<typeof AuthValidation.register>;
export type TLoginPayload = z.infer<typeof AuthValidation.login>;
export type TChangePasswordPayload = z.infer<typeof AuthValidation.changePassword>;
export type TResetPasswordPayload = z.infer<typeof AuthValidation.resetPassword>;

export interface TAuthTokens {
  accessToken: string;
  refreshToken: string;
}
