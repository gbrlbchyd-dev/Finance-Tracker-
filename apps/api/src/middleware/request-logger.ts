import { randomUUID } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { Logger } from "../lib/logger.js";

export interface AppVariables {
  requestId: string;
}

export function createRequestLoggerMiddleware(
  logger: Logger,
): MiddlewareHandler<{ Variables: AppVariables }> {
  return async (c, next) => {
    const requestId = randomUUID();
    const startedAt = performance.now();

    c.set("requestId", requestId);
    c.header("X-Request-Id", requestId);

    try {
      await next();
    } finally {
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      logger.info("HTTP request completed", {
        requestId,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        durationMs,
      });
    }
  };
}
