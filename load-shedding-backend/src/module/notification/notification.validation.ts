import { z } from "zod";

// Notifications are created by the system, not by clients, so only the query is user input.
const listQuery = z.object({
  isRead: z.enum(["true", "false"]).optional(),
  type: z.enum(["SCHEDULE", "OUTAGE", "BILL", "PAYMENT", "SYSTEM"]).optional(),
});

export const NotificationValidation = { listQuery };
