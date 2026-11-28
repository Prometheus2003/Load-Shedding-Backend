import { Router } from "express";

const router = Router();

// Each module registers its router here and is mounted at /api/v1/<path>
const moduleRoutes: { path: string; route: Router }[] = [];

for (const { path, route } of moduleRoutes) router.use(path, route);

export default router;
