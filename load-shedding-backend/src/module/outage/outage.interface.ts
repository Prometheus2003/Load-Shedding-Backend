import type { z } from "zod";
import type { OutageStatus } from "../../generated/prisma/enums.js";
import type { OutageValidation } from "./outage.validation.js";

export type TCreateOutage = z.infer<typeof OutageValidation.create>;
export type TUpdateOutageStatus = z.infer<typeof OutageValidation.updateStatus>;

/**
 * The outage state machine. A status may only move to the statuses listed for it.
 *
 *   REPORTED ──assign──▶ ASSIGNED ──start──▶ IN_PROGRESS ──resolve──▶ RESOLVED
 *      │                    │  ▲ (re-assign)
 *      ├──reject──▶ REJECTED │
 *      └──cancel──▶ CANCELLED ◀┘
 */
export const OUTAGE_TRANSITIONS: Record<OutageStatus, OutageStatus[]> = {
  REPORTED: ["ASSIGNED", "CANCELLED", "REJECTED"],
  ASSIGNED: ["ASSIGNED", "IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["RESOLVED"],
  RESOLVED: [],
  CANCELLED: [],
  REJECTED: [],
};

export const OPEN_OUTAGE_STATUSES: OutageStatus[] = ["REPORTED", "ASSIGNED", "IN_PROGRESS"];
