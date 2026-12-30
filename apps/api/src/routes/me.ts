import {
  ChangePasswordRequestSchema,
  DeleteAccountRequestSchema,
  MeResponseSchema,
  OkResponseSchema,
  UpdateProfileRequestSchema,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import {
  toAuthenticatedUser,
  type AuthRepository,
  type UserRecord,
} from "../lib/auth-types.js";
import { clearSessionCookie } from "../lib/cookies.js";
import {
  constantTimeEqual,
  decryptSecret,
  hashPassword,
  verifyPassword,
} from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import { hashRecoveryCode, matchTotpStep } from "../lib/totp.js";
import { parseJsonBody } from "../lib/validation.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rate-limit.js";

async function verifyMfaIfEnabled(options: {
  authRepo: AuthRepository;
  user: UserRecord;
  totpCode?: string;
  recoveryCode?: string;
  encryptionKey: Buffer;
  nowMs: number;
}): Promise<void> {
  if (!options.user.totpEnabled || !options.user.totpSecretEncrypted) {
    return;
  }
  if (!options.totpCode && !options.recoveryCode) {
    throw new AppError({
      statusCode: 400,
      code: "MFA_REQUIRED",
      message: "Enter a 6-digit authenticator code or recovery code to confirm.",
    });
  }
  if (options.totpCode) {
    const secret = decryptSecret(
      options.user.totpSecretEncrypted,
      options.encryptionKey,
    );
    const step = matchTotpStep(secret, options.totpCode, {
      nowMs: options.nowMs,
    });
    if (step === null) {
      throw new AppError({
        statusCode: 401,
        code: "INVALID_MFA_CODE",
        message: "That 6-digit code didn't match. Try again.",
      });
    }
    const ok = await options.authRepo.consumeTotpStep(options.user.id, step);
    if (!ok) {
      throw new AppError({
        statusCode: 401,
        code: "INVALID_MFA_CODE",
        message: "That 6-digit code was already used. Wait for a new code.",
      });
    }
    return;
  }
  if (options.recoveryCode) {
    const candidateHash = hashRecoveryCode(
      options.recoveryCode,
      options.encryptionKey,
    );
    const unused = await options.authRepo.listUnusedRecoveryCodes(
      options.user.id,
    );
    let matchedId: string | null = null;
    for (const record of unused) {
      if (constantTimeEqual(record.codeHash, candidateHash)) {
        matchedId = record.id;
      }
    }
    if (!matchedId) {
      throw new AppError({
        statusCode: 401,
        code: "INVALID_MFA_CODE",
        message: "That recovery code wasn't valid.",
      });
    }
    const marked = await options.authRepo.markRecoveryCodeUsed(
      options.user.id,
      matchedId,
    );
    if (!marked) {
      throw new AppError({
        statusCode: 401,
        code: "INVALID_MFA_CODE",
        message: "That recovery code was already used.",
      });
    }
  }
}

export function createMeRoute(options: {
  authRepo: AuthRepository;
  cookieSecure: boolean;
  totpEncryptionKey?: Buffer;
  logger?: Logger;
  now?: () => number;
}): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();
  const nowFn = options.now ?? Date.now;
  const requireAuth = createSessionAuthMiddleware({
    authRepo: options.authRepo,
    cookieSecure: options.cookieSecure,
    now: options.now,
  });
  const sensitiveLimiter = createRateLimiter({
    keyPrefix: "me:sensitive",
    max: 10,
    windowMs: 15 * 60 * 1000,
    keyFn: (c) => {
      const user = (c.get as (key: string) => unknown)("authUser") as
        | { id?: string }
        | undefined;
      return user?.id ?? "unknown";
    },
    now: options.now,
  });

  router.use("*", requireAuth);

  router.get("/", (c) => {
    const user = c.get("authUser");
    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(user),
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
    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(updated),
      needsOnboarding: !updated.onboardingCompletedAt,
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
      throw new AppError({
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
        message: "Your current password is incorrect.",
      });
    }

    if (options.totpEncryptionKey) {
      await verifyMfaIfEnabled({
        authRepo: options.authRepo,
        user,
        totpCode: body.totpCode,
        recoveryCode: body.recoveryCode,
        encryptionKey: options.totpEncryptionKey,
        nowMs: nowFn(),
      });
    }

    const nextHash = await hashPassword(body.newPassword);
    await options.authRepo.updatePasswordHash(user.id, nextHash);
    if (options.authRepo.deleteOtherSessions) {
      await options.authRepo.deleteOtherSessions(user.id, sessionIdHash);
    }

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
        throw new AppError({
          statusCode: 401,
          code: "INVALID_CREDENTIALS",
          message: "Your password is incorrect.",
        });
      }
    } else if (
      !body.confirmEmail ||
      body.confirmEmail.toLowerCase() !== user.email.toLowerCase()
    ) {
      throw new AppError({
        statusCode: 400,
        code: "CONFIRM_EMAIL_MISMATCH",
        message: "Type your account email address exactly to confirm deletion.",
      });
    }

    if (options.totpEncryptionKey) {
      await verifyMfaIfEnabled({
        authRepo: options.authRepo,
        user,
        totpCode: body.totpCode,
        recoveryCode: body.recoveryCode,
        encryptionKey: options.totpEncryptionKey,
        nowMs: nowFn(),
      });
    }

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
