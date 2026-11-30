import { z } from "zod";

const listQuery = z.object({
  isRead: z.enum(["true", "false"]).optional(),
  type: z.enum(["SCHEDULE", "OUTAGE", "BILL", "PAYMENT", "SYSTEM"]).optional(),
});

export const NotificationValidation = { listQuery };
