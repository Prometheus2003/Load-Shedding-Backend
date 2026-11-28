import { z } from "zod";

const create = z.object({
  name: z.string("Name is required").trim().min(2).max(80),
  code: z
    .string("Code is required")
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,20}$/, "Code may contain letters, numbers and dashes (2-20 chars)"),
  description: z.string().trim().max(500).optional(),
});

const update = create.partial();

export const ZoneValidation = { create, update };
