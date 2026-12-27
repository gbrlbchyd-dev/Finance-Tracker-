import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { AppError } from "../lib/errors.js";
import { getSessionCookieName } from "../lib/cookies.js";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createCorsMiddleware(allowedOrigin: string): MiddlewareHandler {
  const normalizedAllowed = new URL(allowedOrigin).origin;
  return cors({
    origin: (origin) => (origin === normalizedAllowed ? origin : null),
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Accept"],
    exposeHeaders: ["X-Request-Id", "Retry-After"],
    credentials: true,
    maxAge: 600,
  });
}

function parseOrigin(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

/**
 * CSRF mitigation supplementing SameSite=Lax cookies: verifies Origin (or
 * Referer fallback) matches FRONTEND_ORIGIN on state-changing requests.
 */
export function createOriginGuardMiddleware(options: {
  allowedOrigin: string;
  cookieSecure: boolean;
}): MiddlewareHandler {
  const normalizedAllowed = new URL(options.allowedOrigin).origin;
  const sessionCookieName = getSessionCookieName(options.cookieSecure);

  return async (c, next) => {
    if (!STATE_CHANGING_METHODS.has(c.req.method.toUpperCase())) {
      await next();
      return;
    }

    const originHeader = c.req.header("origin");
    if (originHeader) {
      if (parseOrigin(originHeader) !== normalizedAllowed) {
        throw new AppError({
          statusCode: 403,
          code: "ORIGIN_MISMATCH",
          message: "Request origin is not permitted.",
        });
      }
      await next();
      return;
    }

    const refererHeader = c.req.header("referer");
    if (refererHeader) {
      if (parseOrigin(refererHeader) !== normalizedAllowed) {
        throw new AppError({
          statusCode: 403,
          code: "ORIGIN_MISMATCH",
          message: "Request origin is not permitted.",
        });
      }
      await next();
      return;
    }

    const cookieHeader = c.req.header("cookie") ?? "";
    if (cookieHeader.includes(`${sessionCookieName}=`)) {
      throw new AppError({
        statusCode: 403,
        code: "ORIGIN_REQUIRED",
        message: "Missing request origin for authenticated action.",
      });
    }

    await next();
  };
}
