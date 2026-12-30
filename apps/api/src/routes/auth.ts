import {
  AuthProvidersResponseSchema,
  BRAND,
  GoogleMfaVerifyRequestSchema,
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
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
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
import {
  buildGoogleAuthorizeUrl,
  createDefaultGoogleOAuthVerifier,
  generateOAuthNonce,
  generateOAuthState,
  generatePkcePair,
  type GoogleOAuthOptions,
} from "../lib/google-oauth.js";
import type { Logger } from "../lib/logger.js";
import {
  buildOtpauthUri,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchTotpStep,
} from "../lib/totp.js";
import { parseJsonBody } from "../lib/validation.js";
import {
  createSessionAuthMiddleware,
  type AuthVariables,
} from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rate-limit.js";
import type { AppVariables } from "../middleware/request-logger.js";

const OAUTH_STATE_COOKIE = "pm_oauth_state";
const OAUTH_MFA_COOKIE = "pm_oauth_mfa";
const OAUTH_COOKIE_PATH = "/api/auth/google";
const OAUTH_STATE_MAX_AGE_SECONDS = 600;
const OAUTH_MFA_MAX_AGE_SECONDS = 300;

interface OAuthStatePayload {
  state: string;
  codeVerifier: string;
  nonce: string;
  issuedAt: number;
}

interface OAuthMfaPayload {
  userId: string;
  issuedAt: number;
}

export interface AuthRouteOptions {
  authRepo: AuthRepository;
  logger: Logger;
  cookieSecure: boolean;
  sessionTtlHours: number;
  totpEncryptionKey: Buffer;
  frontendOrigin?: string;
  googleOAuth?: GoogleOAuthOptions;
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
    const matchedStep = matchTotpStep(secret, options.totpCode, {
      nowMs: options.nowMs,
    });
    if (matchedStep === null) {
      return false;
    }
    return options.authRepo.consumeTotpStep(options.user.id, matchedStep);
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
  const frontendBase = (options.frontendOrigin ?? "").replace(/\/+$/, "");

  const googleVerifier = options.googleOAuth
    ? options.googleOAuth.verifier ??
      createDefaultGoogleOAuthVerifier({
        clientId: options.googleOAuth.clientId,
        clientSecret: options.googleOAuth.clientSecret,
        redirectUri: options.googleOAuth.redirectUri,
        now,
      })
    : null;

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
  const googleStartLimiter = createRateLimiter({
    keyPrefix: "auth:google:start",
    max: 20,
    windowMs: 15 * 60 * 1000,
    now,
  });

  const requireAuth = createSessionAuthMiddleware({
    authRepo: options.authRepo,
    cookieSecure: options.cookieSecure,
    now,
  });

  const issueSession = async (
    c: Parameters<typeof setSessionCookie>[0],
    userId: string,
  ): Promise<void> => {
    const rawToken = generateSessionToken();
    const idHash = hashSessionToken(rawToken);
    const expiresAt = new Date(now() + maxAgeSeconds * 1000);
    await options.authRepo.createSession({ idHash, userId, expiresAt });
    void options.authRepo.pruneExpiredSessions?.(new Date(now())).catch(() => undefined);
    setSessionCookie(c, rawToken, {
      secure: options.cookieSecure,
      maxAgeSeconds,
    });
  };

  const oauthCookieAttrs = {
    httpOnly: true,
    secure: options.cookieSecure,
    sameSite: "Lax" as const,
    path: OAUTH_COOKIE_PATH,
  };

  const redirectToFrontend = (c: Parameters<typeof setSessionCookie>[0], suffix: string) =>
    c.redirect(`${frontendBase}${suffix}`, 302);

  router.get("/providers", (c) => {
    c.header("Cache-Control", "no-store");
    const payload = AuthProvidersResponseSchema.parse({
      google: Boolean(options.googleOAuth && googleVerifier),
    });
    return c.json(payload, 200);
  });

  router.get("/google/start", googleStartLimiter.middleware, (c) => {
    c.header("Cache-Control", "no-store");
    if (!options.googleOAuth || !googleVerifier) {
      throw new AppError({
        statusCode: 404,
        code: "PROVIDER_DISABLED",
        message: "Google sign-in is not configured on this server.",
      });
    }

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = generateOAuthState();
    const nonce = generateOAuthNonce();
    const payload: OAuthStatePayload = {
      state,
      codeVerifier,
      nonce,
      issuedAt: now(),
    };

    const sealed = encryptSecret(
      JSON.stringify(payload),
      options.totpEncryptionKey,
    );
    setCookie(c, OAUTH_STATE_COOKIE, sealed, {
      ...oauthCookieAttrs,
      maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
    });

    const authorizeUrl = buildGoogleAuthorizeUrl({
      clientId: options.googleOAuth.clientId,
      redirectUri: options.googleOAuth.redirectUri,
      state,
      nonce,
      codeChallenge,
    });
    return c.redirect(authorizeUrl, 302);
  });

  router.get("/google/callback", async (c) => {
    c.header("Cache-Control", "no-store");
    const sealedState = getCookie(c, OAUTH_STATE_COOKIE);
    deleteCookie(c, OAUTH_STATE_COOKIE, oauthCookieAttrs);

    if (!options.googleOAuth || !googleVerifier) {
      return redirectToFrontend(c, "/?auth_error=google_disabled");
    }

    const providerError = c.req.query("error");
    if (providerError) {
      return redirectToFrontend(c, "/?auth_error=google_cancelled");
    }

    const code = c.req.query("code")?.trim();
    const returnedState = c.req.query("state")?.trim();
    if (!sealedState || !code || !returnedState) {
      return redirectToFrontend(c, "/?auth_error=google_state_invalid");
    }

    let statePayload: OAuthStatePayload;
    try {
      statePayload = JSON.parse(
        decryptSecret(sealedState, options.totpEncryptionKey),
      ) as OAuthStatePayload;
    } catch {
      return redirectToFrontend(c, "/?auth_error=google_state_invalid");
    }

    const stateAgeMs = now() - statePayload.issuedAt;
    if (
      typeof statePayload.state !== "string" ||
      !constantTimeEqual(statePayload.state, returnedState) ||
      stateAgeMs < 0 ||
      stateAgeMs > OAUTH_STATE_MAX_AGE_SECONDS * 1000
    ) {
      return redirectToFrontend(c, "/?auth_error=google_state_invalid");
    }

    let profile: Awaited<
      ReturnType<typeof googleVerifier.exchangeCodeAndVerify>
    >;
    try {
      profile = await googleVerifier.exchangeCodeAndVerify({
        code,
        codeVerifier: statePayload.codeVerifier,
        expectedNonce: statePayload.nonce,
      });
    } catch {
      options.logger.warn("Google OAuth verification failed", {
        requestId: c.get("requestId"),
      });
      return redirectToFrontend(c, "/?auth_error=google_failed");
    }

    if (!profile.emailVerified) {
      return redirectToFrontend(c, "/?auth_error=google_email_unverified");
    }

    let oauthResult: Awaited<ReturnType<AuthRepository["findOrCreateGoogleUser"]>>;
    try {
      oauthResult = await options.authRepo.findOrCreateGoogleUser({
        providerUserId: profile.sub,
        email: profile.email,
      });
    } catch (error) {
      if (error instanceof AppError) {
        if (error.code === "OAUTH_IDENTITY_CONFLICT") {
          return redirectToFrontend(c, "/?auth_error=google_conflict");
        }
        if (error.code === "OAUTH_EMAIL_EXISTS") {
          return redirectToFrontend(c, "/?auth_error=google_email_exists");
        }
      }
      throw error;
    }
    const { user, isNew } = oauthResult;

    if (user.totpEnabled) {
      const mfaPayload: OAuthMfaPayload = { userId: user.id, issuedAt: now() };
      const sealedMfa = encryptSecret(
        JSON.stringify(mfaPayload),
        options.totpEncryptionKey,
      );
      setCookie(c, OAUTH_MFA_COOKIE, sealedMfa, {
        ...oauthCookieAttrs,
        maxAge: OAUTH_MFA_MAX_AGE_SECONDS,
      });
      return redirectToFrontend(c, "/?auth=google_mfa");
    }

    await issueSession(c, user.id);
    options.logger.info(
      isNew ? "User registered via Google" : "User signed in via Google",
      {
        requestId: c.get("requestId"),
        userId: user.id,
      },
    );
    return redirectToFrontend(c, "/");
  });

  router.post("/google/mfa", twoFactorLimiter.middleware, async (c) => {
    const body = await parseJsonBody(c, GoogleMfaVerifyRequestSchema);
    const sealedMfa = getCookie(c, OAUTH_MFA_COOKIE);
    if (!sealedMfa) {
      throw new AppError({
        statusCode: 401,
        code: "MFA_SESSION_EXPIRED",
        message: "Your Google sign-in expired. Please start again.",
      });
    }

    let mfaPayload: OAuthMfaPayload;
    try {
      mfaPayload = JSON.parse(
        decryptSecret(sealedMfa, options.totpEncryptionKey),
      ) as OAuthMfaPayload;
    } catch {
      deleteCookie(c, OAUTH_MFA_COOKIE, oauthCookieAttrs);
      throw new AppError({
        statusCode: 401,
        code: "MFA_SESSION_EXPIRED",
        message: "Your Google sign-in expired. Please start again.",
      });
    }

    const mfaAgeMs = now() - mfaPayload.issuedAt;
    if (
      typeof mfaPayload.userId !== "string" ||
      mfaAgeMs < 0 ||
      mfaAgeMs > OAUTH_MFA_MAX_AGE_SECONDS * 1000
    ) {
      deleteCookie(c, OAUTH_MFA_COOKIE, oauthCookieAttrs);
      throw new AppError({
        statusCode: 401,
        code: "MFA_SESSION_EXPIRED",
        message: "Your Google sign-in expired. Please start again.",
      });
    }

    const user = await options.authRepo.findUserById(mfaPayload.userId);
    if (!user || !user.totpEnabled) {
      deleteCookie(c, OAUTH_MFA_COOKIE, oauthCookieAttrs);
      throw new AppError({
        statusCode: 401,
        code: "MFA_SESSION_EXPIRED",
        message: "Your Google sign-in expired. Please start again.",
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

    deleteCookie(c, OAUTH_MFA_COOKIE, oauthCookieAttrs);
    await issueSession(c, user.id);
    options.logger.info("User signed in via Google with MFA", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(user),
      needsOnboarding: !user.onboardingCompletedAt,
    });
    return c.json(payload, 200);
  });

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

    if (!user || !user.passwordHash) {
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
    const matchedStep = matchTotpStep(secret, body.code, { nowMs: now() });
    if (matchedStep === null) {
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
      await options.authRepo.consumeTotpStep(user.id, matchedStep);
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

    const consumed = await options.authRepo.consumeTotpStep(
      user.id,
      matchedStep,
    );
    if (!consumed) {
      throw new AppError({
        statusCode: 401,
        code: "INVALID_MFA_CODE",
        message:
          "That 6-digit code was already used. Wait for a new code and try again.",
      });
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

    if (user.passwordHash !== null) {
      if (!body.password || body.password.length === 0) {
        throw new AppError({
          statusCode: 400,
          code: "PASSWORD_REQUIRED",
          message: "Enter your current password to turn off two-factor authentication.",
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
