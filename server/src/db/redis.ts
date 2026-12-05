import Redis from "ioredis";
import { config } from "../config";
import { log } from "../logger";

let redis: Redis | null = null;
/** Redis 不可用时的兜底：进程内滑窗计数，保证 demo 不会 500 */
const memory = new Map<string, { count: number; bucket: number }>();

export async function initRedis(): Promise<void> {
  try {
    redis = new Redis(config.redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
    redis.on("error", () => {});
    await redis.connect();
    await redis.ping();
    log.info(`redis connected ${config.redisUrl}`);
  } catch (e) {
    redis = null;
    log.warn("redis unavailable, fallback to in-memory rate limiter", (e as Error).message);
  }
}

export async function closeRedis(): Promise<void> {
  if (redis) await redis.quit().catch(() => undefined);
  redis = null;
}

export async function pingRedis(): Promise<boolean> {
  if (!redis) return false;
  try {
    return (await redis.ping()) === "PONG";
  } catch {
    return false;
  }
}

/** 固定窗口计数：返回 [当前次数, 窗口剩余秒] */
export async function incrWindow(key: string, windowSec = 60): Promise<[number, number]> {
  const bucket = Math.floor(Date.now() / 1000 / windowSec);
  if (redis) {
    try {
      const k = `graph_rag_demo:rl:${key}:${bucket}`;
      const n = await redis.incr(k);
      if (n === 1) await redis.expire(k, windowSec);
      const ttl = await redis.ttl(k);
      return [n, ttl > 0 ? ttl : windowSec];
    } catch {
      /* 降级 */
    }
  }
  const rec = memory.get(key);
  const count = rec && rec.bucket === bucket ? rec.count + 1 : 1;
  memory.set(key, { count, bucket });
  return [count, windowSec - Math.floor((Date.now() / 1000) % windowSec)];
}