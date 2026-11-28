import { z } from "zod";

const create = z.object({
  title: z.string("Title is required").trim().min(5).max(120),
  description: z.string("Description is required").trim().min(10).max(1000),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
});

// technicianId omitted → auto-assign the least busy available technician in the zone
const assign = z.object({ technicianId: z.uuid("Invalid technician id").optional() });

const updateStatus = z
  .object({
    status: z.enum(["IN_PROGRESS", "RESOLVED"], "status must be IN_PROGRESS or RESOLVED"),
    note: z.string().trim().min(5).max(500).optional(),
  })
  .refine((d) => d.status !== "RESOLVED" || d.note, {
    message: "A resolution note is required when resolving",
    path: ["note"],
  });

const withNote = z.object({ note: z.string().trim().min(5).max(500).optional() });
const reject = z.object({ note: z.string("A reason is required").trim().min(5).max(500) });

export const OutageValidation = { create, assign, updateStatus, cancel: withNote, reject };
