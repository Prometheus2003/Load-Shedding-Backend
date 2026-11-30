import { cache } from "../lib/redis.js";

export const GRID_CACHE_PREFIX = "grid:";

export const invalidateGridCache = () => cache.delByPrefix(GRID_CACHE_PREFIX);
