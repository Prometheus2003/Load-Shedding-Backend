import cron from "node-cron";

/**
 * Background jobs (only in the long-running server; serverless platforms don't keep a process alive,
 * so the same work is also triggered on read — see ScheduleServices.syncStatuses and BillServices.syncOverdueBills).
 */
export const startCronJobs = async () => {
  // Imported lazily to avoid a circular import (service → lib → service)
  const [{ ScheduleServices }, { BillServices }] = await Promise.all([
    import("../module/schedule/schedule.service.js"),
    import("../module/bill/bill.service.js"),
  ]);

  // Every minute: SCHEDULED → ACTIVE → COMPLETED
  cron.schedule("* * * * *", () => {
    ScheduleServices.syncStatuses().catch((e) => console.error("Schedule sync failed:", e.message));
  });

  // Every day at 00:05: unpaid bills past their due date become OVERDUE
  cron.schedule("5 0 * * *", async () => {
    const count = await BillServices.syncOverdueBills().catch((e) => {
      console.error("Overdue bill sync failed:", e.message);
      return 0;
    });
    if (count) console.log(`⏰ Marked ${count} bill(s) overdue`);
  });

  console.log("⏰ Cron jobs started");
};
