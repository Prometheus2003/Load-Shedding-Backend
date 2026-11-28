import { z } from "zod";

const create = z.object({
  name: z.string("Name is required").trim().min(2).max(80),
  code: z
    .string("Code is required")
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,20}$/, "Code may contain letters, numbers and dashes (2-20 chars)"),
  capacityMw: z.number("Capacity (MW) is required").positive().max(5000),
  zoneId: z.uuid("Invalid zone id"),
});

const update = create.partial();

export const SubstationValidation = { create, update };
