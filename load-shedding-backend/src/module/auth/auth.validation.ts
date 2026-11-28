import { z } from "zod";

const email = z.email("Invalid email address").trim().toLowerCase();

export const password = z
  .string("Password is required")
  .min(8, "Password must be at least 8 characters")
  .max(64, "Password must be at most 64 characters")
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/\d/, "Password must contain a number");

const otp = z.string().regex(/^\d{6}$/, "Code must be 6 digits");

const register = z.object({
  name: z.string("Name is required").trim().min(2, "Name is too short").max(80),
  email,
  password,
  phone: z
    .string()
    .regex(/^(\+?880|0)1[3-9]\d{8}$/, "Invalid Bangladeshi phone number")
    .optional(),
  meterNumber: z.string("Meter number is required").trim().min(4).max(30),
  address: z.string("Address is required").trim().min(5).max(200),
  areaId: z.uuid("Invalid area id"),
  connectionType: z.enum(["RESIDENTIAL", "COMMERCIAL", "INDUSTRIAL"]).optional(),
});

const login = z.object({ email, password: z.string("Password is required").min(1) });

const emailOnly = z.object({ email });

const verifyEmail = z.object({ email, otp });

const resetPassword = z.object({ email, otp, newPassword: password });

const changePassword = z
  .object({ oldPassword: z.string().min(1, "Old password is required"), newPassword: password })
  .refine((d) => d.oldPassword !== d.newPassword, {
    message: "New password must be different",
    path: ["newPassword"],
  });

const refreshToken = z.object({ refreshToken: z.string().optional() });

const googleIdToken = z.object({ idToken: z.string("idToken is required").min(10) });

export const AuthValidation = {
  register,
  login,
  emailOnly,
  verifyEmail,
  resetPassword,
  changePassword,
  refreshToken,
  googleIdToken,
};
