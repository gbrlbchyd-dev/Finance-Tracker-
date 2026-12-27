import type { Context, MiddlewareHandler } from "hono";
import { AppError } from "../lib/errors.js";

interface WindowEntry {
  count: number;
  resetAt: number;
}

const MAX_TRACKED_KEYS = 10_000;

export function getClientIp(c: Context): string {
  const cfIp = c.req.header("cf-connecting-ip")?.trim();
  if (cfIp) {
    return cfIp;
  }

  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded) {
    // Use the rightmost entry appended by the trusted proxy to reduce spoofing risk.
    const parts = forwarded
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const proxyAppended = parts[parts.length - 1];
    if (proxyAppended) {
      return proxyAppended;
    }
  }

  return "unknown";
}

export interface RateLimiterOptions {
  keyPrefix: string;
  max: number;
  windowMs: number;
  keyFn?: (c: Context) => string;
  now?: () => number;
}

export interface RateLimiter {
  middleware: MiddlewareHandler;
  reset: () => void;
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const store = new Map<string, WindowEntry>();
  const now = options.now ?? Date.now;

  const prune = (currentMs: number): void => {
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= currentMs) {
        store.delete(key);
      }
    }
  };

  const middleware: MiddlewareHandler = async (c, next) => {
    const currentMs = now();
    if (store.size > MAX_TRACKED_KEYS) {
      prune(currentMs);
      if (store.size > MAX_TRACKED_KEYS) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) {
          store.delete(oldestKey);
        }
      }
    }

    const identity = options.keyFn ? options.keyFn(c) : getClientIp(c);
    const key = `${options.keyPrefix}:${identity}`;
    const existing = store.get(key);

    if (!existing || existing.resetAt <= currentMs) {
      store.set(key, {
        count: 1,
        resetAt: currentMs + options.windowMs,
      });
      await next();
      return;
    }

    if (existing.count >= options.max) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.resetAt - currentMs) / 1000),
      );
      c.header("Retry-After", String(retryAfterSeconds));
      throw new AppError({
        statusCode: 429,
        code: "RATE_LIMITED",
        message: "Too many attempts. Please wait a moment and try again.",
      });
    }

    existing.count += 1;
    await next();
  };

  return {
    middleware,
    reset: () => store.clear(),
  };
}
