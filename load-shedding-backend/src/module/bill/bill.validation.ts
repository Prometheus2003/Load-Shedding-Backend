import { z } from "zod";

const create = z.object({
  customerId: z.uuid("Invalid customer id"),
  billingMonth: z
    .string("billingMonth is required")
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "billingMonth must be YYYY-MM"),
  unitsConsumed: z.number("unitsConsumed is required").int().min(0).max(1_000_000),
  // Defaults to the 15th of the following month
  dueDate: z.coerce.date().optional(),
});

export const BillValidation = { create };
