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
