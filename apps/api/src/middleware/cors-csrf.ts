import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { AppError } from "../lib/errors.js";
import { getSessionCookieName } from "../lib/cookies.js";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function normalizeAllowedOrigins(
  input: string | readonly string[],
): Set<string> {
  const list = typeof input === "string" ? [input] : input;
  const origins = new Set<string>();
  for (const raw of list) {
    const parsed = parseOrigin(raw);
    if (parsed) {
      origins.add(parsed);
    }
  }
  return origins;
}

export function createCorsMiddleware(
  allowedOrigin: string | readonly string[],
): MiddlewareHandler {
  const allowedSet = normalizeAllowedOrigins(allowedOrigin);
  return cors({
    origin: (origin) => (allowedSet.has(origin) ? origin : null),
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Accept", "Idempotency-Key"],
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
 * Referer fallback) matches an explicitly allowed origin on state-changing requests.
 */
export function createOriginGuardMiddleware(options: {
  allowedOrigin: string | readonly string[];
  cookieSecure: boolean;
}): MiddlewareHandler {
  const allowedSet = normalizeAllowedOrigins(options.allowedOrigin);
  const sessionCookieName = getSessionCookieName(options.cookieSecure);

  return async (c, next) => {
    if (!STATE_CHANGING_METHODS.has(c.req.method.toUpperCase())) {
      await next();
      return;
    }

    const originHeader = c.req.header("origin");
    if (originHeader) {
      const origin = parseOrigin(originHeader);
      if (!origin || !allowedSet.has(origin)) {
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
      const refererOrigin = parseOrigin(refererHeader);
      if (!refererOrigin || !allowedSet.has(refererOrigin)) {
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
    if (
      cookieHeader.includes(`${sessionCookieName}=`) ||
      cookieHeader.includes("pm_oauth_mfa=")
    ) {
      throw new AppError({
        statusCode: 403,
        code: "ORIGIN_REQUIRED",
        message: "Missing request origin for authenticated action.",
      });
    }

    await next();
  };
}
