import {
  ChangePasswordRequestSchema,
  DeleteAccountRequestSchema,
  MeResponseSchema,
  OkResponseSchema,
  RevokeSessionsResponseSchema,
  SecurityEventsListResponseSchema,
  SessionsListResponseSchema,
  UpdateProfileRequestSchema,
  UuidSchema,
  type SecurityEventType,
} from "@finance-tracker/shared";
import { Hono, type Context } from "hono";
import {
  toAuthenticatedUser,
  type AuthRepository,
} from "../lib/auth-types.js";
import {
  extractRequestMeta,
  summarizeDeviceLabel,
} from "../lib/client-meta.js";
import {
  clearSessionCookie,
  setSessionCookie,
} from "../lib/cookies.js";
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import { verifyMfaIfEnabled } from "../lib/mfa-verify.js";
import { parseJsonBody } from "../lib/validation.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";
import {
  createRateLimiter,
  type RateLimitStore,
} from "../middleware/rate-limit.js";

const REAUTH_MAX_AGE_MS = 10 * 60 * 1000;

export function createMeRoute(options: {
  authRepo: AuthRepository;
  cookieSecure: boolean;
  totpEncryptionKey: Buffer;
  sessionTtlHours?: number;
  rateLimitStore?: RateLimitStore;
  trustCfHeader?: boolean;
  logger?: Logger;
  now?: () => number;
}): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();
  const nowFn = options.now ?? Date.now;
  const maxAgeSeconds = (options.sessionTtlHours ?? 168) * 3600;
  const trustCfHeader = options.trustCfHeader ?? false;

  const requireAuth = createSessionAuthMiddleware({
    authRepo: options.authRepo,
    cookieSecure: options.cookieSecure,
    now: options.now,
  });
  const sensitiveLimiter = createRateLimiter({
    keyPrefix: "me:sensitive",
    max: 10,
    windowMs: 15 * 60 * 1000,
    store: options.rateLimitStore,
    trustCfHeader,
    keyFn: (c) => {
      const user = (c.get as (key: string) => unknown)("authUser") as
        | { id?: string }
        | undefined;
      return user?.id ?? "unknown";
    },
    now: options.now,
  });

  const recordEvent = async (
    c: Context,
    userId: string,
    eventType: SecurityEventType,
  ): Promise<void> => {
    if (!options.authRepo.recordSecurityEvent) {
      return;
    }
    const meta = extractRequestMeta(c, { trustCfHeader });
    try {
      await options.authRepo.recordSecurityEvent({
        userId,
        eventType,
        ipHint: meta.ipHint,
        userAgent: meta.userAgent,
      });
    } catch {
      // Telemetry failures must not break user actions.
    }
  };

  router.use("*", requireAuth);

  router.get("/", async (c) => {
    const user = c.get("authUser");
    const sessionAuthTime = c.get("sessionAuthTime");
    const unusedRecoveryCodesCount =
      user.totpEnabled && options.authRepo.countUnusedRecoveryCodes
        ? await options.authRepo.countUnusedRecoveryCodes(user.id)
        : undefined;
    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(user, {
        unusedRecoveryCodesCount,
        recentAuthAt: sessionAuthTime,
      }),
      needsOnboarding: !user.onboardingCompletedAt,
    });
    return c.json(payload, 200);
  });

  router.patch("/", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, UpdateProfileRequestSchema);
    const updated = await options.authRepo.updateUserProfile({
      userId: user.id,
      defaultCurrency: body.defaultCurrency,
      payCycleNextDate: body.payCycleNextDate,
    });
    if (!updated) {
      throw new AppError({
        statusCode: 404,
        code: "USER_NOT_FOUND",
        message: "Account profile not found.",
      });
    }
    const unusedRecoveryCodesCount =
      updated.totpEnabled && options.authRepo.countUnusedRecoveryCodes
        ? await options.authRepo.countUnusedRecoveryCodes(updated.id)
        : undefined;
    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(updated, {
        unusedRecoveryCodesCount,
        recentAuthAt: c.get("sessionAuthTime"),
      }),
      needsOnboarding: !updated.onboardingCompletedAt,
    });
    return c.json(payload, 200);
  });

  router.get("/sessions", async (c) => {
    const user = c.get("authUser");
    const currentSessionIdHash = c.get("sessionIdHash");
    if (!options.authRepo.listUserSessions) {
      return c.json(SessionsListResponseSchema.parse({ sessions: [] }), 200);
    }
    const rows = await options.authRepo.listUserSessions(user.id);
    const payload = SessionsListResponseSchema.parse({
      sessions: rows.map((row) => ({
        id: row.publicId,
        deviceLabel: summarizeDeviceLabel(row.userAgent),
        ipHint: row.ipHint,
        createdAt: row.createdAt,
        lastSeenAt: row.lastSeenAt,
        expiresAt: row.expiresAt,
        isCurrent: row.idHash === currentSessionIdHash,
      })),
    });
    return c.json(payload, 200);
  });

  router.post(
    "/sessions/revoke-others",
    sensitiveLimiter.middleware,
    async (c) => {
      const user = c.get("authUser");
      const currentSessionIdHash = c.get("sessionIdHash");
      if (!options.authRepo.deleteOtherSessions) {
        throw new AppError({
          statusCode: 501,
          code: "NOT_SUPPORTED",
          message: "Session management is not available right now.",
        });
      }
      const revoked = await options.authRepo.deleteOtherSessions(
        user.id,
        currentSessionIdHash,
      );
      const revokedCount = typeof revoked === "number" ? revoked : 0;
      await recordEvent(c, user.id, "sessions_revoked");
      options.logger?.info("Revoked other active sessions", {
        requestId: c.get("requestId"),
        userId: user.id,
        revokedCount,
      });
      return c.json(
        RevokeSessionsResponseSchema.parse({ ok: true, revokedCount }),
        200,
      );
    },
  );

  router.delete("/sessions/:id", sensitiveLimiter.middleware, async (c) => {
    const user = c.get("authUser");
    const currentPublicId = c.get("sessionPublicId");
    const parsedId = UuidSchema.safeParse(c.req.param("id"));
    if (!parsedId.success) {
      throw new AppError({
        statusCode: 400,
        code: "INVALID_ID",
        message: "Invalid session identifier.",
      });
    }
    if (!options.authRepo.deleteUserSessionByPublicId) {
      throw new AppError({
        statusCode: 501,
        code: "NOT_SUPPORTED",
        message: "Session management is not available right now.",
      });
    }
    if (currentPublicId && parsedId.data === currentPublicId) {
      throw new AppError({
        statusCode: 400,
        code: "CANNOT_REVOKE_CURRENT_SESSION",
        message: "Use Sign out to end your current session.",
      });
    }

    const deleted = await options.authRepo.deleteUserSessionByPublicId(
      user.id,
      parsedId.data,
    );
    if (!deleted) {
      throw new AppError({
        statusCode: 404,
        code: "SESSION_NOT_FOUND",
        message: "Session not found.",
      });
    }
    await recordEvent(c, user.id, "sessions_revoked");
    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  router.get("/security-events", async (c) => {
    const user = c.get("authUser");
    if (!options.authRepo.listSecurityEvents) {
      return c.json(
        SecurityEventsListResponseSchema.parse({ events: [] }),
        200,
      );
    }
    const rows = await options.authRepo.listSecurityEvents(user.id, 25);
    const payload = SecurityEventsListResponseSchema.parse({
      events: rows.map((row) => ({
        id: row.id,
        eventType: row.eventType,
        deviceLabel: summarizeDeviceLabel(row.userAgent),
        ipHint: row.ipHint,
        createdAt: row.createdAt,
      })),
    });
    return c.json(payload, 200);
  });

  router.post("/password", sensitiveLimiter.middleware, async (c) => {
    const user = c.get("authUser");
    const sessionIdHash = c.get("sessionIdHash");
    if (!options.authRepo.updatePasswordHash) {
      throw new AppError({
        statusCode: 501,
        code: "NOT_SUPPORTED",
        message: "Password changes are not available right now.",
      });
    }
    if (!user.passwordHash) {
      throw new AppError({
        statusCode: 400,
        code: "OAUTH_ONLY_ACCOUNT",
        message: "This account signs in with Google and has no password to change.",
      });
    }

    const body = await parseJsonBody(c, ChangePasswordRequestSchema);
    const valid = await verifyPassword(user.passwordHash, body.currentPassword);
    if (!valid) {
      await recordEvent(c, user.id, "login_failed");
      options.logger?.warn("Password change failed: invalid current password", {
        requestId: c.get("requestId"),
        userId: user.id,
      });
      throw new AppError({
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
        message: "Your current password is incorrect.",
      });
    }

    await verifyMfaIfEnabled({
      authRepo: options.authRepo,
      user,
      totpCode: body.totpCode,
      recoveryCode: body.recoveryCode,
      encryptionKey: options.totpEncryptionKey,
      nowMs: nowFn(),
      onFailure: () => recordEvent(c, user.id, "mfa_failed"),
    });

    const nextHash = await hashPassword(body.newPassword);
    await options.authRepo.updatePasswordHash(user.id, nextHash);

    // Rotate current session token and revoke all other device sessions (ASVS V3.2.1).
    const nowMs = nowFn();
    const newRawToken = generateSessionToken();
    const newIdHash = hashSessionToken(newRawToken);
    const meta = extractRequestMeta(c, { trustCfHeader });
    await options.authRepo.createSession({
      idHash: newIdHash,
      userId: user.id,
      expiresAt: new Date(nowMs + maxAgeSeconds * 1000),
      userAgent: meta.userAgent,
      ipHint: meta.ipHint,
      authTime: new Date(nowMs),
    });
    if (options.authRepo.deleteOtherSessions) {
      await options.authRepo.deleteOtherSessions(user.id, newIdHash);
    } else {
      await options.authRepo.deleteSession(sessionIdHash);
    }
    setSessionCookie(c, newRawToken, {
      secure: options.cookieSecure,
      maxAgeSeconds,
    });

    await recordEvent(c, user.id, "password_changed");
    options.logger?.info("Account password changed", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  router.delete("/", sensitiveLimiter.middleware, async (c) => {
    const user = c.get("authUser");
    if (!options.authRepo.deleteUser) {
      throw new AppError({
        statusCode: 501,
        code: "NOT_SUPPORTED",
        message: "Account deletion is not available right now.",
      });
    }

    const body = await parseJsonBody(c, DeleteAccountRequestSchema);
    if (user.passwordHash) {
      if (!body.password || body.password.length === 0) {
        throw new AppError({
          statusCode: 400,
          code: "PASSWORD_REQUIRED",
          message: "Enter your password to permanently delete your account.",
        });
      }
      const valid = await verifyPassword(user.passwordHash, body.password);
      if (!valid) {
        options.logger?.warn("Account deletion failed: invalid password", {
          requestId: c.get("requestId"),
          userId: user.id,
        });
        throw new AppError({
          statusCode: 401,
          code: "INVALID_CREDENTIALS",
          message: "Your password is incorrect.",
        });
      }
    } else {
      const authTimeIso = c.get("sessionAuthTime");
      if (authTimeIso) {
        const authAgeMs = nowFn() - Date.parse(authTimeIso);
        if (!Number.isFinite(authAgeMs) || authAgeMs > REAUTH_MAX_AGE_MS) {
          throw new AppError({
            statusCode: 403,
            code: "REAUTH_REQUIRED",
            message:
              "Re-verify with Google within the last 10 minutes before deleting your account.",
          });
        }
      }
      if (
        !body.confirmEmail ||
        body.confirmEmail.toLowerCase() !== user.email.toLowerCase()
      ) {
        throw new AppError({
          statusCode: 400,
          code: "CONFIRM_EMAIL_MISMATCH",
          message: "Type your account email address exactly to confirm deletion.",
        });
      }
    }

    await verifyMfaIfEnabled({
      authRepo: options.authRepo,
      user,
      totpCode: body.totpCode,
      recoveryCode: body.recoveryCode,
      encryptionKey: options.totpEncryptionKey,
      nowMs: nowFn(),
      onFailure: () => {
        options.logger?.warn("Account deletion failed: invalid MFA code", {
          requestId: c.get("requestId"),
          userId: user.id,
        });
      },
    });

    const deleted = await options.authRepo.deleteUser(user.id);
    if (!deleted) {
      throw new AppError({
        statusCode: 404,
        code: "USER_NOT_FOUND",
        message: "Account profile not found.",
      });
    }

    clearSessionCookie(c, { secure: options.cookieSecure });
    options.logger?.info("Account deleted by user", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  return router;
}
