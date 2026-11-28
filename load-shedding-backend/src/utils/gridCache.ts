import { cache } from "../lib/redis.js";

/**
 * Grid data (zones, substations, feeders, areas) is read constantly and changes rarely —
 * the perfect thing to cache. Every grid write calls this to drop the stale copies.
 */
export const GRID_CACHE_PREFIX = "grid:";

export const invalidateGridCache = () => cache.delByPrefix(GRID_CACHE_PREFIX);
