import { z } from "zod";

const create = z.object({
  name: z.string("Name is required").trim().min(2).max(80),
  postCode: z
    .string()
    .regex(/^\d{4}$/, "Post code must be 4 digits")
    .optional(),
  feederId: z.uuid("Invalid feeder id"),
});

const update = create.partial();

export const AreaValidation = { create, update };
