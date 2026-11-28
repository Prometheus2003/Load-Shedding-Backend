import { z } from "zod";

const phone = z.string().regex(/^(\+?880|0)1[3-9]\d{8}$/, "Invalid Bangladeshi phone number");

const updateMe = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    phone: phone.optional(),
    // Only applied for customers
    address: z.string().trim().min(5).max(200).optional(),
  })
  .strict();

const completeCustomerProfile = z.object({
  meterNumber: z.string("Meter number is required").trim().min(4).max(30),
  address: z.string("Address is required").trim().min(5).max(200),
  areaId: z.uuid("Invalid area id"),
  connectionType: z.enum(["RESIDENTIAL", "COMMERCIAL", "INDUSTRIAL"]).optional(),
});

const availability = z.object({ isAvailable: z.boolean("isAvailable must be true or false") });

export const UserValidation = { updateMe, completeCustomerProfile, availability };
