import type { MiddlewareHandler } from "hono";
import type { AuthRepository, UserRecord } from "../lib/auth-types.js";
import { clearSessionCookie, readSessionCookie } from "../lib/cookies.js";
import { hashSessionToken } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { AppVariables } from "./request-logger.js";

export interface AuthVariables extends AppVariables {
  authUser: UserRecord;
  sessionIdHash: string;
  sessionPublicId?: string;
  sessionAuthTime?: string;
}

export function createSessionAuthMiddleware(options: {
  authRepo: AuthRepository;
  cookieSecure: boolean;
  now?: () => number;
}): MiddlewareHandler<{ Variables: AuthVariables }> {
  const now = options.now ?? Date.now;

  return async (c, next) => {
    const rawToken = readSessionCookie(c, { secure: options.cookieSecure });
    if (!rawToken || rawToken.length < 32) {
      throw new AppError({
        statusCode: 401,
        code: "UNAUTHENTICATED",
        message: "Please sign in to continue.",
      });
    }

    const idHash = hashSessionToken(rawToken);
    const session = await options.authRepo.findSessionWithUser(idHash);
    if (!session) {
      clearSessionCookie(c, { secure: options.cookieSecure });
      throw new AppError({
        statusCode: 401,
        code: "UNAUTHENTICATED",
        message: "Your session has expired. Please sign in again.",
      });
    }

    const currentNowMs = now();
    if (Date.parse(session.expiresAt) <= currentNowMs) {
      await options.authRepo.deleteSession(idHash);
      clearSessionCookie(c, { secure: options.cookieSecure });
      throw new AppError({
        statusCode: 401,
        code: "SESSION_EXPIRED",
        message: "Your session has expired. Please sign in again.",
      });
    }

    c.set("authUser", session.user);
    c.set("sessionIdHash", idHash);
    if (session.sessionPublicId) {
      c.set("sessionPublicId", session.sessionPublicId);
    }
    if (session.authTime) {
      c.set("sessionAuthTime", session.authTime);
    }
    void options.authRepo
      .touchSession?.(idHash, new Date(currentNowMs))
      .catch(() => undefined);

    await next();
  };
}
