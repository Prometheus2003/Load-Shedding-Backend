import { z } from "zod";

const MAX_HOURS = 4;

const startTime = z.coerce.date("startTime must be an ISO date-time");
const endTime = z.coerce.date("endTime must be an ISO date-time");

/** Cross-field rules shared by create + reschedule (superRefine can add several issues). */
const checkWindow = (d: { startTime: Date; endTime: Date }, ctx: z.RefinementCtx) => {
  if (d.startTime.getTime() <= Date.now()) {
    ctx.addIssue({
      code: "custom",
      message: "startTime must be in the future",
      path: ["startTime"],
    });
  }
  if (d.endTime <= d.startTime) {
    ctx.addIssue({ code: "custom", message: "endTime must be after startTime", path: ["endTime"] });
  } else if (d.endTime.getTime() - d.startTime.getTime() > MAX_HOURS * 3600_000) {
    ctx.addIssue({
      code: "custom",
      message: `A single load-shedding slot can't be longer than ${MAX_HOURS} hours`,
      path: ["endTime"],
    });
  }
};

const create = z
  .object({
    feederId: z.uuid("Invalid feeder id"),
    startTime,
    endTime,
    reason: z.string("Reason is required").trim().min(5).max(300),
  })
  .superRefine(checkWindow);

const reschedule = z
  .object({ startTime, endTime, reason: z.string().trim().min(5).max(300).optional() })
  .superRefine(checkWindow);

const generate = z
  .object({
    substationId: z.uuid("Invalid substation id"),
    date: z.iso.date("date must be YYYY-MM-DD"),
    // Shortfall to cover during each slot (MW)
    deficitMw: z.number("deficitMw is required").positive().max(5000),
    fromHour: z.number().int().min(0).max(23).default(17),
    toHour: z.number().int().min(1).max(24).default(23),
    slotHours: z.number().int().min(1).max(MAX_HOURS).default(2),
    reason: z.string().trim().min(5).max(300).default("Generation shortfall"),
    // true = return the plan without saving it
    dryRun: z.boolean().default(false),
  })
  .refine((d) => d.toHour > d.fromHour, {
    message: "toHour must be after fromHour",
    path: ["toHour"],
  })
  .refine((d) => (d.toHour - d.fromHour) % d.slotHours === 0, {
    message: "The window (toHour - fromHour) must divide evenly into slots",
    path: ["slotHours"],
  });

const cancel = z.object({ reason: z.string().trim().min(5).max(300).optional() });

export const ScheduleValidation = { create, reschedule, generate, cancel };
