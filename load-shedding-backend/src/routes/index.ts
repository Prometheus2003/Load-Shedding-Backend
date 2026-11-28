import { Router } from "express";
import { AdminRoutes } from "../module/admin/admin.route.js";
import { AreaRoutes } from "../module/area/area.route.js";
import { AuthRoutes } from "../module/auth/auth.route.js";
import { BillRoutes } from "../module/bill/bill.route.js";
import { FeederRoutes } from "../module/feeder/feeder.route.js";
import { NotificationRoutes } from "../module/notification/notification.route.js";
import { OutageRoutes } from "../module/outage/outage.route.js";
import { PaymentRoutes } from "../module/payment/payment.route.js";
import { ScheduleRoutes } from "../module/schedule/schedule.route.js";
import { SubstationRoutes } from "../module/substation/substation.route.js";
import { UserRoutes } from "../module/user/user.route.js";
import { ZoneRoutes } from "../module/zone/zone.route.js";

const router = Router();

router.get("/", (_req, res) => {
  res.json({
    success: true,
    statusCode: 200,
    message: "⚡ Load Shedding & Power Management API v1",
    data: {
      version: "v1",
      modules: [
        "/api/v1/auth",
        "/api/v1/users",
        "/api/v1/zones",
        "/api/v1/substations",
        "/api/v1/feeders",
        "/api/v1/areas",
        "/api/v1/schedules",
        "/api/v1/outages",
        "/api/v1/bills",
        "/api/v1/payments",
        "/api/v1/notifications",
        "/api/v1/admin",
      ],
    },
  });
});

// Each module registers its router here and is mounted at /api/v1/<path>
const moduleRoutes: { path: string; route: Router }[] = [
  { path: "/auth", route: AuthRoutes },
  { path: "/users", route: UserRoutes },
  { path: "/zones", route: ZoneRoutes },
  { path: "/substations", route: SubstationRoutes },
  { path: "/feeders", route: FeederRoutes },
  { path: "/areas", route: AreaRoutes },
  { path: "/schedules", route: ScheduleRoutes },
  { path: "/outages", route: OutageRoutes },
  { path: "/bills", route: BillRoutes },
  { path: "/payments", route: PaymentRoutes },
  { path: "/notifications", route: NotificationRoutes },
  { path: "/admin", route: AdminRoutes },
];

for (const { path, route } of moduleRoutes) router.use(path, route);

export default router;
