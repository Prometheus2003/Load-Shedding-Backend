import { z } from "zod";
import { password } from "../auth/auth.validation.js";

const updateStatus = z.object({
  status: z.enum(["ACTIVE", "BLOCKED"], "status must be ACTIVE or BLOCKED"),
  reason: z.string().trim().min(5).max(300).optional(),
});

const createTechnician = z.object({
  name: z.string("Name is required").trim().min(2).max(80),
  email: z.email("Invalid email address").trim().toLowerCase(),
  password,
  phone: z
    .string()
    .regex(/^(\+?880|0)1[3-9]\d{8}$/, "Invalid Bangladeshi phone number")
    .optional(),
  employeeId: z.string("Employee id is required").trim().min(3).max(20),
  zoneId: z.uuid("Invalid zone id"),
});

export const AdminValidation = { updateStatus, createTechnician };
