import { randomUUID } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { Logger } from "../lib/logger.js";

export interface AppVariables {
  requestId: string;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;
const UUID_SEGMENT_PATTERN =
  /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi;
const RED_FLUSH_INTERVAL_MS = 5 * 60 * 1000;
const MAX_TRACKED_ROUTES = 64;

interface RouteCounter {
  requests: number;
  errors5xx: number;
  errors4xx: number;
  durationMsSum: number;
  maxDurationMs: number;
}

function normalizeRouteKey(method: string, path: string): string {
  const template = path.startsWith("/api/")
    ? path.replace(UUID_SEGMENT_PATTERN, "/:id")
    : "/";
  return `${method} ${template}`;
}

export function createRequestLoggerMiddleware(
  logger: Logger,
): MiddlewareHandler<{ Variables: AppVariables }> {
  const routeCounters = new Map<string, RouteCounter>();

  const flushRedSummary = (): void => {
    if (routeCounters.size === 0) {
      return;
    }
    const routes = [...routeCounters.entries()].map(([route, stats]) => ({
      route,
      requests: stats.requests,
      errors4xx: stats.errors4xx,
      errors5xx: stats.errors5xx,
      avgDurationMs: Math.round(stats.durationMsSum / stats.requests),
      maxDurationMs: stats.maxDurationMs,
    }));
    routeCounters.clear();
    logger.info("RED metrics summary", {
      windowSeconds: RED_FLUSH_INTERVAL_MS / 1000,
      routes,
    });
  };

  if (process.env.NODE_ENV === "production") {
    const timer = setInterval(flushRedSummary, RED_FLUSH_INTERVAL_MS);
    timer.unref();
  }

  return async (c, next) => {
    const inboundId = c.req.header("x-request-id")?.trim();
    const requestId =
      inboundId && REQUEST_ID_PATTERN.test(inboundId)
        ? inboundId
        : randomUUID();
    const startedAt = performance.now();

    c.set("requestId", requestId);
    c.header("X-Request-Id", requestId);

    try {
      await next();
    } finally {
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      const status = c.res.status;
      if (c.req.path.startsWith("/api/")) {
        const key = normalizeRouteKey(c.req.method, c.req.path);
        const existing = routeCounters.get(key);
        if (existing) {
          existing.requests += 1;
          existing.durationMsSum += durationMs;
          if (durationMs > existing.maxDurationMs) {
            existing.maxDurationMs = durationMs;
          }
          if (status >= 500) existing.errors5xx += 1;
          else if (status >= 400) existing.errors4xx += 1;
        } else if (routeCounters.size < MAX_TRACKED_ROUTES) {
          routeCounters.set(key, {
            requests: 1,
            errors4xx: status >= 400 && status < 500 ? 1 : 0,
            errors5xx: status >= 500 ? 1 : 0,
            durationMsSum: durationMs,
            maxDurationMs: durationMs,
          });
        }
      }
      logger.info("HTTP request completed", {
        requestId,
        method: c.req.method,
        path: c.req.path,
        status,
        durationMs,
      });
    }
  };
}
