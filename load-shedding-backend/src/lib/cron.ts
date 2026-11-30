import cron from "node-cron";

export const startCronJobs = async () => {
  const [{ ScheduleServices }, { BillServices }] = await Promise.all([
    import("../module/schedule/schedule.service.js"),
    import("../module/bill/bill.service.js"),
  ]);

  cron.schedule("* * * * *", () => {
    ScheduleServices.syncStatuses().catch((e) => console.error("Schedule sync failed:", e.message));
  });

  cron.schedule("5 0 * * *", async () => {
    const count = await BillServices.syncOverdueBills().catch((e) => {
      console.error("Overdue bill sync failed:", e.message);
      return 0;
    });
    if (count) console.log(`⏰ Marked ${count} bill(s) overdue`);
  });

  console.log("⏰ Cron jobs started");
};
