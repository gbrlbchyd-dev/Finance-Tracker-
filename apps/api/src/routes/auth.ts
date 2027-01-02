import {
  AuthProvidersResponseSchema,
  BRAND,
  ForgotPasswordRequestSchema,
  GoogleMfaVerifyRequestSchema,
  LoginRequestSchema,
  LoginResponseSchema,
  MeResponseSchema,
  OkResponseSchema,
  RegisterRequestSchema,
  ResetPasswordRequestSchema,
  TotpDisableRequestSchema,
  TotpRegenerateRecoveryCodesRequestSchema,
  TotpRegenerateRecoveryCodesResponseSchema,
  TotpSetupRequestSchema,
  TotpSetupResponseSchema,
  TotpVerifyRequestSchema,
  TotpVerifyResponseSchema,
  type SecurityEventType,
} from "@finance-tracker/shared";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { z } from "zod";
import {
  toAuthenticatedUser,
  type AuthRepository,
  type UserRecord,
} from "../lib/auth-types.js";
import {
  extractRequestMeta,
  hashRateLimitIdentifier,
} from "../lib/client-meta.js";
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
import type { PasswordResetMailer } from "../lib/mailer.js";
import {
  verifyMfaIfEnabled,
  verifySecondFactorCode,
} from "../lib/mfa-verify.js";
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
import {
  createRateLimiter,
  type RateLimitStore,
} from "../middleware/rate-limit.js";
import type { AppVariables } from "../middleware/request-logger.js";

const OAUTH_STATE_COOKIE = "pm_oauth_state";
const OAUTH_MFA_COOKIE = "pm_oauth_mfa";
const OAUTH_COOKIE_PATH = "/api/auth/google";
const OAUTH_STATE_MAX_AGE_SECONDS = 600;
const OAUTH_MFA_MAX_AGE_SECONDS = 300;
const PASSWORD_RESET_TTL_MINUTES = 30;
const PASSWORD_RESET_TTL_MS = PASSWORD_RESET_TTL_MINUTES * 60 * 1000;

interface OAuthStatePayload {
  state: string;
  codeVerifier: string;
  nonce: string;
  issuedAt: number;
  intent?: "login" | "reauth_delete";
  expectedUserId?: string;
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
  mailer?: PasswordResetMailer;
  rateLimitStore?: RateLimitStore;
  trustCfHeader?: boolean;
  issuer?: string;
  now?: () => number;
  rateLimitMax?: {
    register?: number;
    login?: number;
    twoFactor?: number;
    forgotPassword?: number;
    resetPassword?: number;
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

async function parseOptionalJsonBody<T extends z.ZodTypeAny>(
  c: Context,
  schema: T,
): Promise<z.infer<T>> {
  const rawText = await c.req.text();
  if (rawText.trim().length === 0) {
    const emptyParsed = schema.safeParse({});
    if (!emptyParsed.success) {
      throw new AppError({
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message:
          emptyParsed.error.issues[0]?.message ??
          "Please check your input and try again.",
      });
    }
    return emptyParsed.data;
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawText);
  } catch {
    throw new AppError({
      statusCode: 400,
      code: "INVALID_JSON",
      message: "Request body must be valid JSON.",
    });
  }

  const parsed = schema.safeParse(rawJson);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ??
        "Please check your input and try again.",
    });
  }
  return parsed.data;
}

export function createAuthRoutes(
  options: AuthRouteOptions,
): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();
  const now = options.now ?? Date.now;
  const maxAgeSeconds = options.sessionTtlHours * 3600;
  const issuer = options.issuer ?? BRAND.totpIssuer;
  const frontendBase = (options.frontendOrigin ?? "").replace(/\/+$/, "");
  const trustCfHeader = options.trustCfHeader ?? false;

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
    store: options.rateLimitStore,
    trustCfHeader,
    now,
  });
  const loginLimiter = createRateLimiter({
    keyPrefix: "auth:login:ip",
    max: options.rateLimitMax?.login ?? 15,
    windowMs: 15 * 60 * 1000,
    store: options.rateLimitStore,
    trustCfHeader,
    now,
  });
  const loginAccountLimiter = createRateLimiter({
    keyPrefix: "auth:login:acct",
    max: options.rateLimitMax?.login ?? 10,
    windowMs: 15 * 60 * 1000,
    store: options.rateLimitStore,
    trustCfHeader,
    now,
  });
  const twoFactorLimiter = createRateLimiter({
    keyPrefix: "auth:2fa",
    max: options.rateLimitMax?.twoFactor ?? 10,
    windowMs: 15 * 60 * 1000,
    store: options.rateLimitStore,
    trustCfHeader,
    now,
  });
  const googleStartLimiter = createRateLimiter({
    keyPrefix: "auth:google:start",
    max: 20,
    windowMs: 15 * 60 * 1000,
    store: options.rateLimitStore,
    trustCfHeader,
    now,
  });
  const googleCallbackLimiter = createRateLimiter({
    keyPrefix: "auth:google:cb",
    max: 20,
    windowMs: 15 * 60 * 1000,
    store: options.rateLimitStore,
    trustCfHeader,
    now,
  });
  const forgotPasswordIpLimiter = createRateLimiter({
    keyPrefix: "auth:forgot:ip",
    max: options.rateLimitMax?.forgotPassword ?? 5,
    windowMs: 15 * 60 * 1000,
    store: options.rateLimitStore,
    trustCfHeader,
    now,
  });
  const forgotPasswordEmailLimiter = createRateLimiter({
    keyPrefix: "auth:forgot:acct",
    max: 3,
    windowMs: 15 * 60 * 1000,
    store: options.rateLimitStore,
    trustCfHeader,
    now,
  });
  const resetPasswordLimiter = createRateLimiter({
    keyPrefix: "auth:reset:ip",
    max: options.rateLimitMax?.resetPassword ?? 10,
    windowMs: 15 * 60 * 1000,
    store: options.rateLimitStore,
    trustCfHeader,
    now,
  });

  const requireAuth = createSessionAuthMiddleware({
    authRepo: options.authRepo,
    cookieSecure: options.cookieSecure,
    now,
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
      // Telemetry failures must not block authentication flows.
    }
  };

  const issueSession = async (c: Context, userId: string): Promise<void> => {
    const rawToken = generateSessionToken();
    const idHash = hashSessionToken(rawToken);
    const nowDate = new Date(now());
    const expiresAt = new Date(now() + maxAgeSeconds * 1000);
    const meta = extractRequestMeta(c, { trustCfHeader });
    await options.authRepo.createSession({
      idHash,
      userId,
      expiresAt,
      userAgent: meta.userAgent,
      ipHint: meta.ipHint,
      authTime: nowDate,
    });
    void options.authRepo
      .pruneExpiredSessions?.(nowDate)
      .catch(() => undefined);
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

  const redirectToFrontend = (c: Context, suffix: string) =>
    c.redirect(`${frontendBase}${suffix}`, 302);

  router.get("/providers", (c) => {
    c.header("Cache-Control", "no-store");
    const payload = AuthProvidersResponseSchema.parse({
      google: Boolean(options.googleOAuth && googleVerifier),
      passwordReset: Boolean(
        options.mailer && options.authRepo.createPasswordResetToken,
      ),
    });
    return c.json(payload, 200);
  });

  router.get("/google/start", googleStartLimiter.middleware, async (c) => {
    c.header("Cache-Control", "no-store");
    if (!options.googleOAuth || !googleVerifier) {
      throw new AppError({
        statusCode: 404,
        code: "PROVIDER_DISABLED",
        message: "Google sign-in is not configured on this server.",
      });
    }

    const intentParam = c.req.query("intent");
    let intent: "login" | "reauth_delete" = "login";
    let expectedUserId: string | undefined;
    let loginHint: string | undefined;
    let maxAgeSecondsHint: number | undefined;

    if (intentParam === "reauth_delete") {
      const rawSessionToken = readSessionCookie(c, {
        secure: options.cookieSecure,
      });
      if (!rawSessionToken || rawSessionToken.length < 32) {
        return redirectToFrontend(c, "/login?auth_error=google_state_invalid");
      }
      const activeSession = await options.authRepo.findSessionWithUser(
        hashSessionToken(rawSessionToken),
      );
      if (!activeSession || Date.parse(activeSession.expiresAt) <= now()) {
        return redirectToFrontend(c, "/login?auth_error=google_state_invalid");
      }
      intent = "reauth_delete";
      expectedUserId = activeSession.user.id;
      loginHint = activeSession.user.email;
      maxAgeSecondsHint = 60;
    }

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = generateOAuthState();
    const nonce = generateOAuthNonce();
    const payload: OAuthStatePayload = {
      state,
      codeVerifier,
      nonce,
      issuedAt: now(),
      intent,
      ...(expectedUserId ? { expectedUserId } : {}),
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
      loginHint,
      maxAgeSeconds: maxAgeSecondsHint,
    });
    return c.redirect(authorizeUrl, 302);
  });

  router.get("/google/callback", googleCallbackLimiter.middleware, async (c) => {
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

    let reauthSessionIdHash: string | null = null;
    if (statePayload.intent === "reauth_delete") {
      if (!statePayload.expectedUserId) {
        return redirectToFrontend(c, "/login?auth_error=google_state_invalid");
      }
      const rawSessionToken = readSessionCookie(c, {
        secure: options.cookieSecure,
      });
      if (!rawSessionToken || rawSessionToken.length < 32) {
        return redirectToFrontend(c, "/login?auth_error=google_state_invalid");
      }
      reauthSessionIdHash = hashSessionToken(rawSessionToken);
      const activeSession =
        await options.authRepo.findSessionWithUser(reauthSessionIdHash);
      if (
        !activeSession ||
        Date.parse(activeSession.expiresAt) <= now() ||
        activeSession.user.id !== statePayload.expectedUserId
      ) {
        return redirectToFrontend(c, "/login?auth_error=google_state_invalid");
      }
      if (
        profile.email.trim().toLowerCase() !==
        activeSession.user.email.trim().toLowerCase()
      ) {
        return redirectToFrontend(c, "/security?reauth_error=mismatch");
      }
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
          return redirectToFrontend(
            c,
            statePayload.intent === "reauth_delete"
              ? "/security?reauth_error=mismatch"
              : "/?auth_error=google_conflict",
          );
        }
        if (error.code === "OAUTH_EMAIL_EXISTS") {
          return redirectToFrontend(
            c,
            statePayload.intent === "reauth_delete"
              ? "/security?reauth_error=mismatch"
              : "/?auth_error=google_email_exists",
          );
        }
      }
      throw error;
    }
    const { user, isNew } = oauthResult;

    if (statePayload.intent === "reauth_delete" && reauthSessionIdHash) {
      if (!statePayload.expectedUserId || user.id !== statePayload.expectedUserId) {
        return redirectToFrontend(c, "/security?reauth_error=mismatch");
      }
      await options.authRepo.updateSessionAuthTime?.(
        reauthSessionIdHash,
        new Date(now()),
      );
      options.logger.info("User re-authenticated via Google for account deletion", {
        requestId: c.get("requestId"),
        userId: user.id,
      });
      return redirectToFrontend(c, "/security?reauth=delete_ready");
    }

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
    await recordEvent(c, user.id, "login_success");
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

    const mfaOk = await verifySecondFactorCode({
      authRepo: options.authRepo,
      user,
      totpCode: body.totpCode,
      recoveryCode: body.recoveryCode,
      encryptionKey: options.totpEncryptionKey,
      nowMs: now(),
    });
    if (!mfaOk) {
      await recordEvent(c, user.id, "mfa_failed");
      options.logger.warn("Google MFA verification failed", {
        requestId: c.get("requestId"),
        userId: user.id,
      });
      throw new AppError({
        statusCode: 401,
        code: "INVALID_MFA_CODE",
        message:
          "That verification code wasn't right. Check your authenticator app or use a recovery code.",
      });
    }

    deleteCookie(c, OAUTH_MFA_COOKIE, oauthCookieAttrs);
    await issueSession(c, user.id);
    await recordEvent(c, user.id, "login_success");
    options.logger.info("User signed in via Google with MFA", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(user, {
        recentAuthAt: new Date(now()).toISOString(),
      }),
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
    await recordEvent(c, user.id, "login_success");
    options.logger.info("User registered", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    const payload = MeResponseSchema.parse({
      user: toAuthenticatedUser(user, {
        recentAuthAt: new Date(now()).toISOString(),
      }),
      needsOnboarding: !user.onboardingCompletedAt,
    });
    return c.json(payload, 201);
  });

  router.post("/login", loginLimiter.middleware, async (c) => {
    const body = await parseJsonBody(c, LoginRequestSchema);
    const accountLimit = await loginAccountLimiter.consume(
      hashRateLimitIdentifier(body.email),
    );
    if (!accountLimit.allowed) {
      c.header("Retry-After", String(accountLimit.retryAfterSeconds));
      throw new AppError({
        statusCode: 429,
        code: "RATE_LIMITED",
        message: "Too many attempts. Please wait a moment and try again.",
      });
    }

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
      await recordEvent(c, user.id, "login_failed");
      options.logger.warn("Login failed: invalid password", {
        requestId: c.get("requestId"),
        userId: user.id,
      });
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

      const mfaOk = await verifySecondFactorCode({
        authRepo: options.authRepo,
        user,
        totpCode: body.totpCode,
        recoveryCode: body.recoveryCode,
        encryptionKey: options.totpEncryptionKey,
        nowMs: now(),
      });
      if (!mfaOk) {
        await recordEvent(c, user.id, "mfa_failed");
        options.logger.warn("Login failed: invalid MFA code", {
          requestId: c.get("requestId"),
          userId: user.id,
        });
        throw new AppError({
          statusCode: 401,
          code: "INVALID_MFA_CODE",
          message:
            "That verification code wasn't right. Check your authenticator app or use a recovery code.",
        });
      }
    }

    await issueSession(c, user.id);
    await recordEvent(c, user.id, "login_success");
    options.logger.info("User signed in", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    const payload = LoginResponseSchema.parse({
      status: "authenticated",
      user: toAuthenticatedUser(user, {
        recentAuthAt: new Date(now()).toISOString(),
      }),
      needsOnboarding: !user.onboardingCompletedAt,
    });
    return c.json(payload, 200);
  });

  router.post(
    "/forgot-password",
    forgotPasswordIpLimiter.middleware,
    async (c) => {
      if (!options.mailer || !options.authRepo.createPasswordResetToken) {
        throw new AppError({
          statusCode: 404,
          code: "PROVIDER_DISABLED",
          message: "Password reset email is not configured on this server.",
        });
      }

      const body = await parseJsonBody(c, ForgotPasswordRequestSchema);
      const emailLimit = await forgotPasswordEmailLimiter.consume(
        hashRateLimitIdentifier(body.email),
      );
      if (!emailLimit.allowed) {
        // Return identical 200 OK to avoid disclosing whether an email exists.
        return c.json(OkResponseSchema.parse({ ok: true }), 200);
      }

      const user = await options.authRepo.findUserByEmail(body.email);
      if (!user) {
        await verifyDummyPassword("password-reset-timing-pad");
        return c.json(OkResponseSchema.parse({ ok: true }), 200);
      }

      await recordEvent(c, user.id, "password_reset_requested");

      if (!user.passwordHash) {
        try {
          await options.mailer.sendOAuthOnlyRecoveryNotice({
            to: user.email,
            loginUrl: `${frontendBase}/login`,
          });
        } catch (error) {
          options.logger.error("Failed to send OAuth recovery notice", {
            requestId: c.get("requestId"),
            userId: user.id,
            error,
          });
        }
        return c.json(OkResponseSchema.parse({ ok: true }), 200);
      }

      const rawToken = generateSessionToken();
      const tokenHash = hashSessionToken(rawToken);
      const expiresAt = new Date(now() + PASSWORD_RESET_TTL_MS);

      await options.authRepo.createPasswordResetToken({
        userId: user.id,
        tokenHash,
        expiresAt,
      });

      const resetUrl = `${frontendBase}/reset-password#token=${encodeURIComponent(rawToken)}`;
      try {
        await options.mailer.sendPasswordResetEmail({
          to: user.email,
          resetUrl,
          expiresMinutes: PASSWORD_RESET_TTL_MINUTES,
        });
        options.logger.info("Password reset email dispatched", {
          requestId: c.get("requestId"),
          userId: user.id,
        });
      } catch (error) {
        options.logger.error("Failed to send password reset email", {
          requestId: c.get("requestId"),
          userId: user.id,
          error,
        });
      }

      return c.json(OkResponseSchema.parse({ ok: true }), 200);
    },
  );

  router.post(
    "/reset-password",
    resetPasswordLimiter.middleware,
    async (c) => {
      if (!options.authRepo.resetPasswordWithToken) {
        throw new AppError({
          statusCode: 501,
          code: "NOT_SUPPORTED",
          message: "Password reset is not available right now.",
        });
      }

      const body = await parseJsonBody(c, ResetPasswordRequestSchema);
      const tokenHash = hashSessionToken(body.token);
      const newPasswordHash = await hashPassword(body.newPassword);

      const result = await options.authRepo.resetPasswordWithToken({
        tokenHash,
        newPasswordHash,
        now: new Date(now()),
      });

      if (!result) {
        throw new AppError({
          statusCode: 400,
          code: "INVALID_RESET_TOKEN",
          message:
            "This password reset link is invalid or has expired. Request a new link.",
        });
      }

      clearSessionCookie(c, { secure: options.cookieSecure });
      await recordEvent(c, result.userId, "password_reset_completed");
      options.logger.info("Password reset completed", {
        requestId: c.get("requestId"),
        userId: result.userId,
      });

      return c.json(OkResponseSchema.parse({ ok: true }), 200);
    },
  );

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

    const body = await parseOptionalJsonBody(c, TotpSetupRequestSchema);
    if (user.passwordHash !== null) {
      if (!body.password || body.password.length === 0) {
        throw new AppError({
          statusCode: 400,
          code: "PASSWORD_REQUIRED",
          message: "Enter your current password to set up two-factor authentication.",
        });
      }
      const passwordValid = await verifyPassword(user.passwordHash, body.password);
      if (!passwordValid) {
        await recordEvent(c, user.id, "login_failed");
        throw new AppError({
          statusCode: 401,
          code: "INVALID_CREDENTIALS",
          message: "Your current password is incorrect.",
        });
      }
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
    const sessionIdHash = c.get("sessionIdHash");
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
      await recordEvent(c, user.id, "mfa_failed");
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
      await options.authRepo.deleteOtherSessions?.(user.id, sessionIdHash);
      await recordEvent(c, user.id, "totp_enabled");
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
      await recordEvent(c, user.id, "mfa_failed");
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

  twoFactorRouter.post("/recovery-codes/regenerate", async (c) => {
    const user = c.get("authUser");
    if (!options.authRepo.replaceRecoveryCodes) {
      throw new AppError({
        statusCode: 501,
        code: "NOT_SUPPORTED",
        message: "Recovery code regeneration is not available right now.",
      });
    }
    if (!user.totpEnabled) {
      throw new AppError({
        statusCode: 400,
        code: "TWO_FACTOR_NOT_ENABLED",
        message: "Turn on two-factor authentication before regenerating codes.",
      });
    }

    const body = await parseJsonBody(c, TotpRegenerateRecoveryCodesRequestSchema);
    if (user.passwordHash !== null) {
      if (!body.password || body.password.length === 0) {
        throw new AppError({
          statusCode: 400,
          code: "PASSWORD_REQUIRED",
          message: "Enter your current password to regenerate recovery codes.",
        });
      }
      const passwordValid = await verifyPassword(user.passwordHash, body.password);
      if (!passwordValid) {
        await recordEvent(c, user.id, "login_failed");
        throw new AppError({
          statusCode: 401,
          code: "INVALID_CREDENTIALS",
          message: "Your current password is incorrect.",
        });
      }
    }

    await verifyMfaIfEnabled({
      authRepo: options.authRepo,
      user,
      totpCode: body.totpCode,
      encryptionKey: options.totpEncryptionKey,
      nowMs: now(),
      onFailure: () => recordEvent(c, user.id, "mfa_failed"),
    });

    const recoveryCodes = generateRecoveryCodes(8);
    const codeHashes = recoveryCodes.map((code) =>
      hashRecoveryCode(code, options.totpEncryptionKey),
    );
    await options.authRepo.replaceRecoveryCodes(user.id, codeHashes);
    await recordEvent(c, user.id, "recovery_codes_regenerated");
    options.logger.info("Two-factor recovery codes regenerated", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    return c.json(
      TotpRegenerateRecoveryCodesResponseSchema.parse({ recoveryCodes }),
      200,
    );
  });

  twoFactorRouter.post("/disable", async (c) => {
    const user = c.get("authUser");
    const sessionIdHash = c.get("sessionIdHash");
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
        await recordEvent(c, user.id, "login_failed");
        throw new AppError({
          statusCode: 401,
          code: "INVALID_CREDENTIALS",
          message: "Your current password is incorrect.",
        });
      }
    }

    const mfaOk = await verifySecondFactorCode({
      authRepo: options.authRepo,
      user,
      totpCode: body.totpCode,
      recoveryCode: body.recoveryCode,
      encryptionKey: options.totpEncryptionKey,
      nowMs: now(),
    });
    if (!mfaOk) {
      await recordEvent(c, user.id, "mfa_failed");
      throw new AppError({
        statusCode: 401,
        code: "INVALID_MFA_CODE",
        message:
          "That verification code wasn't right. Check your authenticator app or use a recovery code.",
      });
    }

    await options.authRepo.disableTotp(user.id);
    await options.authRepo.deleteOtherSessions?.(user.id, sessionIdHash);
    await recordEvent(c, user.id, "totp_disabled");
    options.logger.info("Two-factor authentication disabled", {
      requestId: c.get("requestId"),
      userId: user.id,
    });

    return c.json(OkResponseSchema.parse({ ok: true }), 200);
  });

  router.route("/2fa", twoFactorRouter);

  return router;
}
