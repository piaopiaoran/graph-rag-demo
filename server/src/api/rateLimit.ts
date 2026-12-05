import type { NextFunction, Request, Response } from "express";
import { config } from "../config";
import { incrWindow } from "../db/redis";

/**
 * 固定窗口限流：Redis 计数，Redis 挂了自动降级到进程内。
 * 面试点：读接口和写接口给不同配额，建图是重活。
 */
export function rateLimit(scope: string, limit = config.rateLimitPerMin) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const ip =
      (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
      req.socket.remoteAddress ||
      "unknown";
    try {
      const [count, resetIn] = await incrWindow(`${scope}:${ip}`);
      res.setHeader("X-RateLimit-Limit", String(limit));
      res.setHeader("X-RateLimit-Remaining", String(Math.max(0, limit - count)));
      res.setHeader("X-RateLimit-Reset", String(resetIn));
      if (count > limit) {
        res.status(429).json({
          error: "rate_limited",
          message: `超过 ${limit} 次/分钟，请 ${resetIn}s 后再试`,
          retryAfter: resetIn,
        });
        return;
      }
    } catch {
      /* 限流本身不应该阻断业务 */
    }
    next();
  };
}