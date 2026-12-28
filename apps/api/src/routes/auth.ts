import {
  BRAND,
  LoginRequestSchema,
  LoginResponseSchema,
  MeResponseSchema,
  OkResponseSchema,
  RegisterRequestSchema,
  TotpDisableRequestSchema,
  TotpSetupResponseSchema,
  TotpVerifyRequestSchema,
  TotpVerifyResponseSchema,
} from "@finance-tracker/shared";
import { Hono } from "hono";
import {
  toAuthenticatedUser,
  type AuthRepository,
  type UserRecord,
} from "../lib/auth-types.js";
import {
  clearSessionCookie,
  readSessionCookie,
  setSessionCookie,
} from "../lib/cookies.js";
import {
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyDummyPassword,
  verifyPassword,
} from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import {
  buildOtpauthUri,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from "../lib/totp.js";
import { parseJsonBody } from "../lib/validation.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rate-limit.js";
import type { AppVariables } from "../middleware/request-logger.js";

export interface AuthRouteOptions {
  authRepo: AuthRepository;
  logger: Logger;
  cookieSecure: boolean;
  sessionTtlHours: number;
  totpEncryptionKey: Buffer;
  issuer?: string;
  now?: () => number;
  rateLimitMax?: {
    register?: number;
    login?: number;
    twoFactor?: number;
  };
}

function isPgUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

async function consumeMatchingRecoveryCode(
  authRepo: AuthRepository,
  userId: string,
  rawCode: string,
  key: Buffer,
): Promise<boolean> {
  const candidateHash = hashRecoveryCode(rawCode, key);
  const unusedCodes = await authRepo.listUnusedRecoveryCodes(userId);

  let matchedId: string | null = null;
  for (const record of unusedCodes) {
    if (constantTimeEqual(record.codeHash, candidateHash)) {
      matchedId = record.id;
    }
  }

  if (!matchedId) {
    return false;
  }

  return authRepo.markRecoveryCodeUsed(userId, matchedId);
}

async function verifySecondFactor(options: {
  authRepo: AuthRepository;
  user: UserRecord;
  totpCode?: string;
  recoveryCode?: string;
  encryptionKey: Buffer;
  nowMs: number;
}): Promise<boolean> {
  if (!options.user.totpSecretEncrypted) {
    return false;
  }

  if (options.totpCode) {
    const secret = decryptSecret(
      options.user.totpSecretEncrypted,
      options.encryptionKey,
    );
    return verifyTotpCode(secret, options.totpCode, { nowMs: options.nowMs });
  }

  if (options.recoveryCode) {
    return consumeMatchingRecoveryCode(
      options.authRepo,
      options.user.id,
      options.recoveryCode,
      options.encryptionKey,
    );
  }

  return false;
}

export function createAuthRoutes(
  options: AuthRouteOptions,
): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();
  const now = options.now ?? Date.now;
  const maxAgeSeconds = options.sessionTtlHours * 3600;
  const issuer = options.issuer ?? BRAND.totpIssuer;

  const registerLimiter = createRateLimiter({
    keyPrefix: "auth:register",
    max: options.rateLimitMax?.register ?? 10,
    windowMs: 15 * 60 * 1000,
    now,
  });
  const loginLimiter = createRateLimiter({
    keyPrefix: "auth:login",
    max: options.rateLimitMax?.login ?? 15,
    windowMs: 15 * 60 * 1000,
    now,
  });
  const twoFactorLimiter = createRateLimiter({
    keyPrefix: "auth:2fa",
    max: options.rateLimitMax?.twoFactor ?? 10,
    windowMs: 15 * 60 * 1000,
    now,
  });

  const requireAuth = createSessionAuthMiddleware({
    authRepo: options.authRepo,
    cookieSecure: options.cookieSecure,
    now,
  });

  const issueSession = async (c: Parameters<typeof setSessionCookie>[0], userId: string): Promise<void> => {
    const rawToken = generateSessionToken();
    const idHash = hashSessionToken(rawToken);
    const expiresAt = new Date(now() + maxAgeSeconds * 1000);
    await options.authRepo.createSession({ idHash, userId, expiresAt });
    setSessionCookie(c, rawToken, {
      secure: options.cookieSecure,
      maxAgeSeconds,
    });
  };

  router.post("/register", registerLimiter.middleware, async (c) => {
    const body = await parseJsonBody(c, RegisterRequestSchema);
    const passwordHash = await hashPassword(body.password);

    let user: UserRecord;
    try {
      user = await options.authRepo.createUser({
        email: body.email,
        passwordHash,
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new AppError({
          statusCode: 409,
          code: "EMAIL_TAKEN",
          message:
            "An account with that email already exists. Try signing in instead.",
        });
      }
      throw error;
    }

    await issueSession(c, user.id);
    options.logger.info("User registered", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(user),
      needsOnboarding: !user.onboardingCompletedAt,
    });
    return c.json(payload, 201);
  });

  router.post("/login", loginLimiter.middleware, async (c) => {
    const body = await parseJsonBody(c, LoginRequestSchema);
    const user = await options.authRepo.findUserByEmail(body.email);

    if (!user) {
      await verifyDummyPassword(body.password);
      throw new AppError({
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
        message: "Email or password is incorrect.",
      });
    }

    const passwordValid = await verifyPassword(user.passwordHash, body.password);
    if (!passwordValid) {
      throw new AppError({
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
        message: "Email or password is incorrect.",
      });
    }

    if (user.totpEnabled) {
      if (!body.totpCode && !body.recoveryCode) {
        const challenge = LoginResponseSchema.parse({ status: "mfa_required" });
        return c.json(challenge, 200);
      }

      const mfaOk = await verifySecondFactor({
        authRepo: options.authRepo,
        user,
        totpCode: body.totpCode,
        recoveryCode: body.recoveryCode,
        encryptionKey: options.totpEncryptionKey,
        nowMs: now(),
      });
      if (!mfaOk) {
        throw new AppError({
          statusCode: 401,
          code: "INVALID_MFA_CODE",
          message:
            "That verification code wasn't right. Check your authenticator app or use a recovery code.",
        });
      }
    }

    await issueSession(c, user.id);
    options.logger.info("User signed in", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    const payload = LoginResponseSchema.parse({
      status: "authenticated",
      user: toAuthenticatedUser(user),
      needsOnboarding: !user.onboardingCompletedAt,
    });
    return c.json(payload, 200);
  });

  router.post("/logout", async (c) => {
    const rawToken = readSessionCookie(c, { secure: options.cookieSecure });
    if (rawToken && rawToken.length >= 32) {
      await options.authRepo.deleteSession(hashSessionToken(rawToken));
    }
    clearSessionCookie(c, { secure: options.cookieSecure });
    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  const twoFactorRouter = new Hono<{ Variables: AuthVariables }>();
  twoFactorRouter.use("*", requireAuth);
  twoFactorRouter.use("*", twoFactorLimiter.middleware);

  twoFactorRouter.post("/setup", async (c) => {
    const user = c.get("authUser");
    if (user.totpEnabled) {
      throw new AppError({
        statusCode: 409,
        code: "TWO_FACTOR_ALREADY_ENABLED",
        message: "Two-factor authentication is already turned on.",
      });
    }

    const secret = generateTotpSecret();
    const encrypted = encryptSecret(secret, options.totpEncryptionKey);
    await options.authRepo.setPendingTotpSecret(user.id, encrypted);

    const payload = TotpSetupResponseSchema.parse({
      secret,
      otpauthUri: buildOtpauthUri({
        secret,
        accountName: user.email,
        issuer,
      }),
      issuer,
      accountName: user.email,
    });
    return c.json(payload, 200);
  });

  twoFactorRouter.post("/verify", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, TotpVerifyRequestSchema);

    if (!user.totpSecretEncrypted) {
      throw new AppError({
        statusCode: 400,
        code: "TWO_FACTOR_NOT_INITIALIZED",
        message: "Start two-factor setup before entering a code.",
      });
    }

    const secret = decryptSecret(
      user.totpSecretEncrypted,
      options.totpEncryptionKey,
    );
    const valid = verifyTotpCode(secret, body.code, { nowMs: now() });
    if (!valid) {
      throw new AppError({
        statusCode: 401,
        code: "INVALID_MFA_CODE",
        message:
          "That 6-digit code didn't match. Check the time on your device and try again.",
      });
    }

    if (!user.totpEnabled) {
      const recoveryCodes = generateRecoveryCodes(8);
      const codeHashes = recoveryCodes.map((code) =>
        hashRecoveryCode(code, options.totpEncryptionKey),
      );
      await options.authRepo.enableTotpWithRecoveryCodes(user.id, codeHashes);
      options.logger.info("Two-factor authentication enabled", {
        requestId: c.get("requestId"),
        userId: user.id,
      });

      const payload = TotpVerifyResponseSchema.parse({
        enabled: true,
        verified: true,
        recoveryCodes,
      });
      return c.json(payload, 200);
    }

    return c.json(
      TotpVerifyResponseSchema.parse({ enabled: true, verified: true }),
      200,
    );
  });

  twoFactorRouter.post("/disable", async (c) => {
    const user = c.get("authUser");
    const body = await parseJsonBody(c, TotpDisableRequestSchema);

    if (!user.totpEnabled) {
      throw new AppError({
        statusCode: 400,
        code: "TWO_FACTOR_NOT_ENABLED",
        message: "Two-factor authentication is already turned off.",
      });
    }

    const passwordValid = await verifyPassword(user.passwordHash, body.password);
    if (!passwordValid) {
      throw new AppError({
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
        message: "Your current password is incorrect.",
      });
    }

    const mfaOk = await verifySecondFactor({
      authRepo: options.authRepo,
      user,
      totpCode: body.totpCode,
      recoveryCode: body.recoveryCode,
      encryptionKey: options.totpEncryptionKey,
      nowMs: now(),
    });
    if (!mfaOk) {
      throw new AppError({
        statusCode: 401,
        code: "INVALID_MFA_CODE",
        message:
          "That verification code wasn't right. Check your authenticator app or use a recovery code.",
      });
    }

    await options.authRepo.disableTotp(user.id);
    options.logger.info("Two-factor authentication disabled", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  router.route("/2fa", twoFactorRouter);

  return router;
}
