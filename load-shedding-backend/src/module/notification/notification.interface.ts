import type { z } from "zod";
import type { NotificationValidation } from "./notification.validation.js";

export type TNotificationQuery = z.infer<typeof NotificationValidation.listQuery>;
