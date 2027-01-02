import type { Context, MiddlewareHandler } from "hono";
import type { DatabasePool } from "../db/pool.js";
import { extractClientIp } from "../lib/client-meta.js";
import { AppError } from "../lib/errors.js";

interface WindowEntry {
  count: number;
  resetAt: number;
}

const MAX_TRACKED_KEYS = 10_000;
const DB_PRUNE_INTERVAL_MS = 5 * 60 * 1000;

export function getClientIp(
  c: Context,
  options: { trustCfHeader?: boolean } = {},
): string {
  return extractClientIp(c, options);
}

export interface RateLimitHitResult {
  count: number;
  resetAtMs: number;
}

export interface RateLimitStore {
  increment(
    bucketKey: string,
    windowMs: number,
    nowMs: number,
  ): Promise<RateLimitHitResult>;
  pruneExpired?(beforeMs: number): Promise<void>;
}

/**
 * Durable PostgreSQL-backed fixed-window store (`public.rate_limit_buckets`) so
 * auth-critical rate limits survive Render free-tier restarts and sleeps.
 */
export function createPgRateLimitStore(pool: DatabasePool): RateLimitStore {
  let lastPruneMs = 0;

  return {
    async increment(bucketKey, windowMs, nowMs): Promise<RateLimitHitResult> {
      const nowIso = new Date(nowMs).toISOString();
      const nextResetIso = new Date(nowMs + windowMs).toISOString();
      const clampedKey = bucketKey.slice(0, 256);

      const res = await pool.query<{ count: number; reset_at: Date }>(
        `
        INSERT INTO rate_limit_buckets (bucket_key, count, reset_at)
        VALUES ($1, 1, $2::timestamptz)
        ON CONFLICT (bucket_key) DO UPDATE
        SET
          count = CASE
            WHEN rate_limit_buckets.reset_at <= $3::timestamptz THEN 1
            ELSE rate_limit_buckets.count + 1
          END,
          reset_at = CASE
            WHEN rate_limit_buckets.reset_at <= $3::timestamptz THEN $2::timestamptz
            ELSE rate_limit_buckets.reset_at
          END
        RETURNING count, reset_at
        `,
        [clampedKey, nextResetIso, nowIso],
      );

      if (nowMs - lastPruneMs >= DB_PRUNE_INTERVAL_MS) {
        lastPruneMs = nowMs;
        void this.pruneExpired?.(nowMs).catch(() => undefined);
      }

      const row = res.rows[0];
      if (!row) {
        return { count: 1, resetAtMs: nowMs + windowMs };
      }
      return {
        count: Number(row.count),
        resetAtMs: row.reset_at.getTime(),
      };
    },

    async pruneExpired(beforeMs): Promise<void> {
      await pool.query(
        "DELETE FROM rate_limit_buckets WHERE reset_at <= $1::timestamptz",
        [new Date(beforeMs).toISOString()],
      );
    },
  };
}

export interface RateLimiterOptions {
  keyPrefix: string;
  max: number;
  windowMs: number;
  keyFn?: (c: Context) => string;
  trustCfHeader?: boolean;
  store?: RateLimitStore;
  now?: () => number;
}

export interface RateLimitConsumeResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  middleware: MiddlewareHandler;
  consume: (identity: string) => Promise<RateLimitConsumeResult>;
  reset: () => void;
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const memoryStore = new Map<string, WindowEntry>();
  const now = options.now ?? Date.now;

  const pruneMemory = (currentMs: number): void => {
    for (const [key, entry] of memoryStore.entries()) {
      if (entry.resetAt <= currentMs) {
        memoryStore.delete(key);
      }
    }
  };

  const consume = async (identity: string): Promise<RateLimitConsumeResult> => {
    const currentMs = now();
    const key = `${options.keyPrefix}:${identity}`.slice(0, 256);

    if (options.store) {
      const hit = await options.store.increment(key, options.windowMs, currentMs);
      if (hit.count > options.max) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((hit.resetAtMs - currentMs) / 1000),
        );
        return { allowed: false, retryAfterSeconds };
      }
      return { allowed: true, retryAfterSeconds: 0 };
    }

    if (memoryStore.size > MAX_TRACKED_KEYS) {
      pruneMemory(currentMs);
      if (memoryStore.size > MAX_TRACKED_KEYS) {
        const oldestKey = memoryStore.keys().next().value;
        if (oldestKey !== undefined) {
          memoryStore.delete(oldestKey);
        }
      }
    }

    const existing = memoryStore.get(key);
    if (!existing || existing.resetAt <= currentMs) {
      memoryStore.set(key, {
        count: 1,
        resetAt: currentMs + options.windowMs,
      });
      return { allowed: true, retryAfterSeconds: 0 };
    }

    if (existing.count >= options.max) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.resetAt - currentMs) / 1000),
      );
      return { allowed: false, retryAfterSeconds };
    }

    existing.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  };

  const middleware: MiddlewareHandler = async (c, next) => {
    const identity = options.keyFn
      ? options.keyFn(c)
      : extractClientIp(c, { trustCfHeader: options.trustCfHeader });
    const result = await consume(identity);
    if (!result.allowed) {
      c.header("Retry-After", String(result.retryAfterSeconds));
      throw new AppError({
        statusCode: 429,
        code: "RATE_LIMITED",
        message: "Too many attempts. Please wait a moment and try again.",
      });
    }
    await next();
  };

  return {
    middleware,
    consume,
    reset: () => memoryStore.clear(),
  };
}
