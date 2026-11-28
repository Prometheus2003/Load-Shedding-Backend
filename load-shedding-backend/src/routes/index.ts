import { Router } from "express";
import { AuthRoutes } from "../module/auth/auth.route.js";
import { UserRoutes } from "../module/user/user.route.js";

const router = Router();

// Each module registers its router here and is mounted at /api/v1/<path>
const moduleRoutes: { path: string; route: Router }[] = [
  { path: "/auth", route: AuthRoutes },
  { path: "/users", route: UserRoutes },
];

for (const { path, route } of moduleRoutes) router.use(path, route);

export default router;
