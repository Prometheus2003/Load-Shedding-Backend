import type { z } from "zod";
import type { ScheduleValidation } from "./schedule.validation.js";

export type TCreateSchedule = z.infer<typeof ScheduleValidation.create>;
export type TReschedule = z.infer<typeof ScheduleValidation.reschedule>;
export type TGenerateSchedule = z.infer<typeof ScheduleValidation.generate>;

export interface TPlannedSlot {
  startTime: Date;
  endTime: Date;
  feeders: { id: string; code: string; name: string; priority: string; loadMw: number }[];
  shedMw: number;
}
