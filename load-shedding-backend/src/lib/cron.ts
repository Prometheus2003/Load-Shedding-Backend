import cron from "node-cron";
import { prisma } from "./prisma.js";

/**
 * Background jobs (only in the long-running server; serverless platforms don't keep a process alive,
 * so the same work is also triggered on read — see ScheduleServices.syncStatuses).
 */
export const startCronJobs = async () => {
  // Imported lazily to avoid a circular import (service → lib → service)
  const { ScheduleServices } = await import("../module/schedule/schedule.service.js");

  // Every minute: SCHEDULED → ACTIVE → COMPLETED
  cron.schedule("* * * * *", () => {
    ScheduleServices.syncStatuses().catch((e) => console.error("Schedule sync failed:", e.message));
  });

  // Every day at 00:05: unpaid bills past their due date become OVERDUE
  cron.schedule("5 0 * * *", async () => {
    const { count } = await prisma.bill.updateMany({
      where: { status: "UNPAID", dueDate: { lt: new Date() }, isDeleted: false },
      data: { status: "OVERDUE" },
    });
    if (count) console.log(`⏰ Marked ${count} bill(s) overdue`);
  });

  console.log("⏰ Cron jobs started");
};
