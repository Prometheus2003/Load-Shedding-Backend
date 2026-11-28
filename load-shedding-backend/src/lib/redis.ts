import { createClient } from "redis";
import { config } from "../config/index.js";

/**
 * A tiny key/value interface used for OTPs and caching.
 * - With REDIS_URL set: a real Redis client (use Upstash/Redis Cloud in production).
 * - Without it (local dev): an in-memory Map with expiry, so the app runs with zero setup.
 * Code elsewhere only calls `cache.get/set/del/delByPrefix`, so it never knows which one it got.
 */
interface CacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  delByPrefix(prefix: string): Promise<void>;
  /** Seconds until the key expires, like Redis TTL: -2 = missing, -1 = no expiry. */
  ttl(key: string): Promise<number>;
}

class MemoryStore implements CacheStore {
  private store = new Map<string, { value: string; expiresAt: number | null }>();

  async get(key: string) {
    const item = this.store.get(key);
    if (!item) return null;
    if (item.expiresAt && item.expiresAt < Date.now()) {
      this.store.delete(key);
      return null;
    }
    return item.value;
  }

  async set(key: string, value: string, ttlSeconds?: number) {
    this.store.set(key, { value, expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null });
  }

  async del(key: string) {
    this.store.delete(key);
  }

  async delByPrefix(prefix: string) {
    for (const key of this.store.keys()) if (key.startsWith(prefix)) this.store.delete(key);
  }

  async ttl(key: string) {
    if ((await this.get(key)) === null) return -2;
    const { expiresAt } = this.store.get(key)!;
    return expiresAt ? Math.floor((expiresAt - Date.now()) / 1000) : -1;
  }
}

class RedisStore implements CacheStore {
  constructor(private client: ReturnType<typeof createClient>) {}

  async get(key: string) {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlSeconds?: number) {
    if (ttlSeconds) await this.client.set(key, value, { EX: ttlSeconds });
    else await this.client.set(key, value);
  }

  async del(key: string) {
    await this.client.del(key);
  }

  async delByPrefix(prefix: string) {
    // SCAN instead of KEYS so we never block Redis on a big keyspace
    for await (const keys of this.client.scanIterator({ MATCH: `${prefix}*`, COUNT: 100 })) {
      if (keys.length) await this.client.del(keys);
    }
  }

  async ttl(key: string) {
    return this.client.ttl(key);
  }
}

let redisClient: ReturnType<typeof createClient> | null = null;
export let cache: CacheStore = new MemoryStore();

export const connectRedis = async () => {
  if (redisClient) return; // already connected (serverless warm start)
  if (!config.redis_url) {
    console.log("⚠️  REDIS_URL not set: using in-memory cache (development only)");
    return;
  }
  try {
    redisClient = createClient({ url: config.redis_url });
    redisClient.on("error", (err) => console.error("Redis error:", err.message));
    await redisClient.connect();
    cache = new RedisStore(redisClient);
    console.log("✅ Redis connected");
  } catch (err) {
    redisClient = null;
    console.error(
      `⚠️  Redis connection failed (${(err as Error).message}): falling back to in-memory cache`,
    );
  }
};

/** Read-through cache helper: return cached JSON or compute, store and return it. */
export const remember = async <T>(key: string, ttlSeconds: number, fn: () => Promise<T>) => {
  const hit = await cache.get(key);
  if (hit) return JSON.parse(hit) as T;
  const value = await fn();
  await cache.set(key, JSON.stringify(value), ttlSeconds);
  return value;
};
