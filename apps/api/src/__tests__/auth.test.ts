import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
  AuthProvidersResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  OkResponseSchema,
  RevokeSessionsResponseSchema,
  SecurityEventsListResponseSchema,
  SessionsListResponseSchema,
  TotpRegenerateRecoveryCodesResponseSchema,
  TotpSetupResponseSchema,
  TotpVerifyResponseSchema,
} from "@finance-tracker/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type {
  AuthRepository,
  RecoveryCodeRecord,
  SecurityEventRecord,
  UserRecord,
  UserSessionRecord,
} from "../lib/auth-types.js";
import { deriveEncryptionKey } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import type { PasswordResetMailer } from "../lib/mailer.js";
import { generateTotpCode } from "../lib/totp.js";

const ORIGIN = "http://localhost:5173";
const KEY = deriveEncryptionKey("test-totp-key-that-is-at-least-32-chars-long");

function createTestLogger(): Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function createMemoryAuthRepo(): AuthRepository {
  const users = new Map<string, UserRecord>();
  const oauthIdentities = new Map<string, string>();
  const sessions = new Map<string, UserSessionRecord & { userId: string }>();
  const recoveryCodes = new Map<string, Array<RecoveryCodeRecord & { usedAt: string | null }>>();
  const resetTokens = new Map<
    string,
    { id: string; userId: string; expiresAt: string; usedAt: string | null }
  >();
  const securityEvents = new Map<string, SecurityEventRecord[]>();

  return {
    async createUser({ email, passwordHash }) {
      for (const existing of users.values()) {
        if (existing.email.toLowerCase() === email.toLowerCase()) {
          const err = new Error("duplicate key") as Error & { code?: string };
          err.code = "23505";
          throw err;
        }
      }
      const nowIso = new Date().toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email,
        passwordHash,
        defaultCurrency: "PHP",
        payCycleNextDate: null,
        onboardingCompletedAt: null,
        totpSecretEncrypted: null,
        totpEnabled: false,
        totpLastUsedStep: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      users.set(user.id, user);
      return user;
    },
    async findOrCreateGoogleUser({ providerUserId, email }) {
      const existingUserId = oauthIdentities.get(`google:${providerUserId}`);
      if (existingUserId) {
        const linked = users.get(existingUserId);
        if (linked) {
          return { user: linked, isNew: false };
        }
      }
      const normalized = email.toLowerCase();
      for (const existing of users.values()) {
        if (existing.email.toLowerCase() === normalized) {
          const linkedSub = [...oauthIdentities.entries()].find(
            ([key, uid]) => key.startsWith("google:") && uid === existing.id,
          );
          if (linkedSub) {
            throw new AppError({
              statusCode: 409,
              code: "OAUTH_IDENTITY_CONFLICT",
              message:
                "This email is already linked to a different Google account.",
            });
          }
          if (existing.passwordHash !== null) {
            throw new AppError({
              statusCode: 409,
              code: "OAUTH_EMAIL_EXISTS",
              message:
                "An account with this email already exists. Sign in with your password instead.",
            });
          }
          oauthIdentities.set(`google:${providerUserId}`, existing.id);
          return { user: existing, isNew: false };
        }
      }
      const nowIso = new Date().toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email: normalized,
        passwordHash: null,
        defaultCurrency: "PHP",
        payCycleNextDate: null,
        onboardingCompletedAt: null,
        totpSecretEncrypted: null,
        totpEnabled: false,
        totpLastUsedStep: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      users.set(user.id, user);
      oauthIdentities.set(`google:${providerUserId}`, user.id);
      return { user, isNew: true };
    },
    async findUserByEmail(email) {
      for (const user of users.values()) {
        if (user.email.toLowerCase() === email.toLowerCase()) {
          return user;
        }
      }
      return null;
    },
    async findUserById(userId) {
      return users.get(userId) ?? null;
    },
    async createSession({
      idHash,
      userId,
      expiresAt,
      userAgent = null,
      ipHint = null,
      authTime,
    }) {
      const authIso = (authTime ?? new Date()).toISOString();
      sessions.set(idHash, {
        idHash,
        publicId: randomUUID(),
        userId,
        userAgent,
        ipHint,
        createdAt: authIso,
        lastSeenAt: authIso,
        expiresAt: expiresAt.toISOString(),
        authTime: authIso,
      });
    },
    async findSessionWithUser(idHash) {
      const session = sessions.get(idHash);
      if (!session) return null;
      const user = users.get(session.userId);
      if (!user) return null;
      return {
        sessionIdHash: idHash,
        sessionPublicId: session.publicId,
        expiresAt: session.expiresAt,
        authTime: session.authTime,
        user,
      };
    },
    async deleteSession(idHash) {
      sessions.delete(idHash);
    },
    async touchSession(idHash, nowDate) {
      const session = sessions.get(idHash);
      if (session) {
        session.lastSeenAt = nowDate.toISOString();
      }
    },
    async updateSessionAuthTime(idHash, authTime) {
      const session = sessions.get(idHash);
      if (session) {
        session.authTime = authTime.toISOString();
        session.lastSeenAt = authTime.toISOString();
      }
    },
    async listUserSessions(userId) {
      return [...sessions.values()]
        .filter((s) => s.userId === userId)
        .map(({ userId: _uid, ...rest }) => rest);
    },
    async deleteUserSessionByPublicId(userId, publicId) {
      for (const [idHash, s] of sessions.entries()) {
        if (s.userId === userId && s.publicId === publicId) {
          sessions.delete(idHash);
          return true;
        }
      }
      return false;
    },
    async deleteAllUserSessions(userId) {
      let count = 0;
      for (const [idHash, s] of sessions.entries()) {
        if (s.userId === userId) {
          sessions.delete(idHash);
          count += 1;
        }
      }
      return count;
    },
    async deleteOtherSessions(userId, keepSessionIdHash) {
      let count = 0;
      for (const [idHash, s] of sessions.entries()) {
        if (s.userId === userId && idHash !== keepSessionIdHash) {
          sessions.delete(idHash);
          count += 1;
        }
      }
      return count;
    },
    async setPendingTotpSecret(userId, encryptedSecret) {
      const user = users.get(userId);
      if (user) {
        user.totpSecretEncrypted = encryptedSecret;
        user.totpEnabled = false;
        user.totpLastUsedStep = null;
      }
    },
    async enableTotpWithRecoveryCodes(userId, codeHashes) {
      const user = users.get(userId);
      if (user) {
        user.totpEnabled = true;
      }
      recoveryCodes.set(
        userId,
        codeHashes.map((codeHash) => ({
          id: randomUUID(),
          codeHash,
          usedAt: null,
        })),
      );
    },
    async replaceRecoveryCodes(userId, codeHashes) {
      recoveryCodes.set(
        userId,
        codeHashes.map((codeHash) => ({
          id: randomUUID(),
          codeHash,
          usedAt: null,
        })),
      );
    },
    async countUnusedRecoveryCodes(userId) {
      return (recoveryCodes.get(userId) ?? []).filter((r) => r.usedAt === null)
        .length;
    },
    async consumeTotpStep(userId, step) {
      const user = users.get(userId);
      if (!user) return false;
      if (user.totpLastUsedStep !== null && user.totpLastUsedStep >= step) {
        return false;
      }
      user.totpLastUsedStep = step;
      return true;
    },
    async listUnusedRecoveryCodes(userId) {
      return (recoveryCodes.get(userId) ?? [])
        .filter((row) => row.usedAt === null)
        .map(({ id, codeHash }) => ({ id, codeHash }));
    },
    async markRecoveryCodeUsed(userId, codeId) {
      const list = recoveryCodes.get(userId) ?? [];
      const row = list.find((item) => item.id === codeId && item.usedAt === null);
      if (!row) return false;
      row.usedAt = new Date().toISOString();
      return true;
    },
    async disableTotp(userId) {
      const user = users.get(userId);
      if (user) {
        user.totpEnabled = false;
        user.totpSecretEncrypted = null;
        user.totpLastUsedStep = null;
      }
      recoveryCodes.delete(userId);
    },
    async updateUserProfile({ userId, defaultCurrency, payCycleNextDate }) {
      const user = users.get(userId);
      if (!user) return null;
      if (defaultCurrency !== undefined) user.defaultCurrency = defaultCurrency;
      if (payCycleNextDate !== undefined) user.payCycleNextDate = payCycleNextDate;
      user.updatedAt = new Date().toISOString();
      return user;
    },
    async updatePasswordHash(userId, passwordHash) {
      const user = users.get(userId);
      if (user) {
        user.passwordHash = passwordHash;
      }
    },
    async deleteUser(userId) {
      if (!users.has(userId)) return false;
      users.delete(userId);
      recoveryCodes.delete(userId);
      securityEvents.delete(userId);
      for (const [idHash, s] of sessions.entries()) {
        if (s.userId === userId) sessions.delete(idHash);
      }
      for (const [tok, row] of resetTokens.entries()) {
        if (row.userId === userId) resetTokens.delete(tok);
      }
      return true;
    },
    async createPasswordResetToken({ userId, tokenHash, expiresAt }) {
      for (const row of resetTokens.values()) {
        if (row.userId === userId && row.usedAt === null) {
          row.usedAt = new Date().toISOString();
        }
      }
      resetTokens.set(tokenHash, {
        id: randomUUID(),
        userId,
        expiresAt: expiresAt.toISOString(),
        usedAt: null,
      });
    },
    async resetPasswordWithToken({ tokenHash, newPasswordHash, now }) {
      const row = resetTokens.get(tokenHash);
      if (!row || row.usedAt !== null || Date.parse(row.expiresAt) <= now.getTime()) {
        return null;
      }
      const user = users.get(row.userId);
      if (!user || user.passwordHash === null) {
        return null;
      }
      for (const existing of resetTokens.values()) {
        if (existing.userId === row.userId && existing.usedAt === null) {
          existing.usedAt = now.toISOString();
        }
      }
      user.passwordHash = newPasswordHash;
      for (const [idHash, s] of sessions.entries()) {
        if (s.userId === user.id) sessions.delete(idHash);
      }
      return { userId: user.id };
    },
    async recordSecurityEvent({ userId, eventType, ipHint, userAgent }) {
      const list = securityEvents.get(userId) ?? [];
      list.unshift({
        id: randomUUID(),
        eventType,
        ipHint,
        userAgent,
        createdAt: new Date().toISOString(),
      });
      securityEvents.set(userId, list.slice(0, 100));
    },
    async listSecurityEvents(userId, limit) {
      return (securityEvents.get(userId) ?? []).slice(0, limit);
    },
  };
}

function extractCookieHeader(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  return setCookie.split(";")[0] ?? "";
}

describe("auth & optional TOTP 2FA routes", () => {
  it("registers, sets HttpOnly SameSite=Lax cookie, returns needsOnboarding, and rejects duplicate emails", async () => {
    const authRepo = createMemoryAuthRepo();
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      auth: {
        authRepo,
        frontendOrigin: ORIGIN,
        cookieSecure: false,
        sessionTtlHours: 168,
        totpEncryptionKey: KEY,
      },
    });

    const registerRes = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "alex@example.com",
        password: "a-very-secure-passphrase",
      }),
    });
    expect(registerRes.status).toBe(201);
    const setCookie = registerRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).not.toContain("Max-Age=0");

    const cookie = extractCookieHeader(registerRes);
    const registerBody = MeResponseSchema.parse(await registerRes.json());
    expect(registerBody.needsOnboarding).toBe(true);
    expect(registerBody.user.totpEnabled).toBe(false);

    const meRes = await app.request("/api/me", {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(200);
    expect(MeResponseSchema.parse(await meRes.json()).user.email).toBe(
      "alex@example.com",
    );

    const dupRes = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "ALEX@example.com",
        password: "another-secure-passphrase",
      }),
    });
    expect(dupRes.status).toBe(409);
    expect(ApiErrorResponseSchema.parse(await dupRes.json()).error.code).toBe(
      "EMAIL_TAKEN",
    );
  });

  it("blocks cross-origin CSRF mutations and rate limits repeated login attempts", async () => {
    const authRepo = createMemoryAuthRepo();
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      auth: {
        authRepo,
        frontendOrigin: ORIGIN,
        cookieSecure: false,
        sessionTtlHours: 168,
        totpEncryptionKey: KEY,
        rateLimitMax: { login: 2 },
      },
    });

    const csrfRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ email: "a@example.com", password: "wrong" }),
    });
    expect(csrfRes.status).toBe(403);

    for (let i = 0; i < 2; i += 1) {
      const res = await app.request("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: ORIGIN },
        body: JSON.stringify({ email: "a@example.com", password: "wrong" }),
      });
      expect(res.status).toBe(401);
    }

    const limitedRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ email: "a@example.com", password: "wrong" }),
    });
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get("retry-after")).toBeTruthy();
  });

  it("supports full optional TOTP 2FA setup, login challenge, single-use recovery code, and disable", async () => {
    let currentNow = 1_766_827_200_000;
    const authRepo = createMemoryAuthRepo();
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      auth: {
        authRepo,
        frontendOrigin: ORIGIN,
        cookieSecure: false,
        sessionTtlHours: 168,
        totpEncryptionKey: KEY,
        now: () => currentNow,
      },
    });

    const regRes = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "mfa@example.com",
        password: "strong-passphrase-123",
      }),
    });
    const cookie = extractCookieHeader(regRes);

    const setupRes = await app.request("/api/auth/2fa/setup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({ password: "strong-passphrase-123" }),
    });
    expect(setupRes.status).toBe(200);
    const setup = TotpSetupResponseSchema.parse(await setupRes.json());
    expect(setup.issuer).toBe("Paymargin");
    const setupTotpCode = generateTotpCode(setup.secret, currentNow);

    const verifyRes = await app.request("/api/auth/2fa/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({ code: setupTotpCode }),
    });
    expect(verifyRes.status).toBe(200);
    const verified = TotpVerifyResponseSchema.parse(await verifyRes.json());
    expect(verified.recoveryCodes).toHaveLength(8);
    const recoveryCode = verified.recoveryCodes?.[0] ?? "";

    // Replaying the setup TOTP code within the same 30s window is rejected
    const totpReplayRes = await app.request("/api/auth/2fa/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({ code: setupTotpCode }),
    });
    expect(totpReplayRes.status).toBe(401);
    expect(
      ApiErrorResponseSchema.parse(await totpReplayRes.json()).error.code,
    ).toBe("INVALID_MFA_CODE");

    await app.request("/api/auth/logout", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: cookie },
    });

    const afterLogoutMe = await app.request("/api/me", {
      headers: { Cookie: cookie },
    });
    expect(afterLogoutMe.status).toBe(401);

    const challengeRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "mfa@example.com",
        password: "strong-passphrase-123",
      }),
    });
    expect(challengeRes.status).toBe(200);
    expect(LoginResponseSchema.parse(await challengeRes.json()).status).toBe(
      "mfa_required",
    );

    const recoveryLoginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "mfa@example.com",
        password: "strong-passphrase-123",
        recoveryCode,
      }),
    });
    expect(recoveryLoginRes.status).toBe(200);
    const nextCookie = extractCookieHeader(recoveryLoginRes);
    expect(LoginResponseSchema.parse(await recoveryLoginRes.json()).status).toBe(
      "authenticated",
    );

    const replayRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "mfa@example.com",
        password: "strong-passphrase-123",
        recoveryCode,
      }),
    });
    expect(replayRes.status).toBe(401);

    // Advance one 30s step before disabling 2FA with a fresh TOTP code
    currentNow += 30_000;
    const disableTotpCode = generateTotpCode(setup.secret, currentNow);
    const disableRes = await app.request("/api/auth/2fa/disable", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: nextCookie,
      },
      body: JSON.stringify({
        password: "strong-passphrase-123",
        totpCode: disableTotpCode,
      }),
    });
    expect(disableRes.status).toBe(200);
  });

  it("updates payCycleNextDate and defaultCurrency via PATCH /api/me", async () => {
    const authRepo = createMemoryAuthRepo();
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      auth: {
        authRepo,
        frontendOrigin: ORIGIN,
        cookieSecure: false,
        sessionTtlHours: 168,
        totpEncryptionKey: KEY,
      },
    });

    // Unauthenticated rejected
    const unauthRes = await app.request("/api/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ payCycleNextDate: "2027-01-15" }),
    });
    expect(unauthRes.status).toBe(401);

    const regRes = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "prefs@example.com",
        password: "strong-passphrase-123",
      }),
    });
    expect(regRes.status).toBe(201);
    const cookie = extractCookieHeader(regRes);

    // Empty payload rejected
    const emptyRes = await app.request("/api/me", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({}),
    });
    expect(emptyRes.status).toBe(400);

    // Valid update
    const patchRes = await app.request("/api/me", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({
        defaultCurrency: "USD",
        payCycleNextDate: "2027-01-31",
      }),
    });
    expect(patchRes.status).toBe(200);
    const updated = MeResponseSchema.parse(await patchRes.json());
    expect(updated.user.defaultCurrency).toBe("USD");
    expect(updated.user.payCycleNextDate).toBe("2027-01-31");

    // Clearing payday to null succeeds and persists on GET /api/me
    const clearRes = await app.request("/api/me", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({ payCycleNextDate: null }),
    });
    expect(clearRes.status).toBe(200);
    const meRes = await app.request("/api/me", { headers: { Cookie: cookie } });
    expect(meRes.status).toBe(200);
    const me = MeResponseSchema.parse(await meRes.json());
    expect(me.user.payCycleNextDate).toBeNull();
    expect(me.user.defaultCurrency).toBe("USD");
  });

  it("exposes GET /api/auth/providers=false and 404s /google/start when unconfigured", async () => {
    const authRepo = createMemoryAuthRepo();
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      auth: {
        authRepo,
        frontendOrigin: ORIGIN,
        cookieSecure: false,
        sessionTtlHours: 168,
        totpEncryptionKey: KEY,
      },
    });

    const providersRes = await app.request("/api/auth/providers");
    expect(providersRes.status).toBe(200);
    expect(AuthProvidersResponseSchema.parse(await providersRes.json())).toEqual({
      google: false,
      passwordReset: false,
    });

    const startRes = await app.request("/api/auth/google/start");
    expect(startRes.status).toBe(404);
    expect(ApiErrorResponseSchema.parse(await startRes.json()).error.code).toBe(
      "PROVIDER_DISABLED",
    );
  });

  it("completes Google OAuth PKCE flow, enforces MFA, blocks pre-hijacking, and handles passwordless 2FA disable", async () => {
    let currentNow = 1_766_827_200_000;
    const authRepo = createMemoryAuthRepo();
    let mockProfile = {
      sub: "google-sub-123",
      email: "oauth-new@example.com",
      emailVerified: true,
    };
    const verifier = {
      exchangeCodeAndVerify: vi.fn(async () => mockProfile),
    };

    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      auth: {
        authRepo,
        frontendOrigin: ORIGIN,
        cookieSecure: false,
        sessionTtlHours: 168,
        totpEncryptionKey: KEY,
        now: () => currentNow,
        googleOAuth: {
          clientId: "test-client-id.apps.googleusercontent.com",
          clientSecret: "test-client-secret",
          redirectUri: `${ORIGIN}/api/auth/google/callback`,
          verifier,
        },
      },
    });

    // 1. Provider discovery reports google: true
    const providersRes = await app.request("/api/auth/providers");
    expect(providersRes.status).toBe(200);
    expect(AuthProvidersResponseSchema.parse(await providersRes.json())).toEqual({
      google: true,
      passwordReset: false,
    });

    // 2. Start OAuth flow & capture state + encrypted cookie
    const startRes = await app.request("/api/auth/google/start");
    expect(startRes.status).toBe(302);
    const authorizeLocation = startRes.headers.get("location") ?? "";
    expect(authorizeLocation).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    expect(authorizeLocation).toContain("code_challenge_method=S256");
    const authorizeUrl = new URL(authorizeLocation);
    expect(authorizeUrl.searchParams.get("scope")).toBe("openid email");
    const state = authorizeUrl.searchParams.get("state") ?? "";
    expect(state.length).toBeGreaterThan(10);
    const stateCookie = extractCookieHeader(startRes);
    expect(stateCookie).toContain("pm_oauth_state=");

    // 3. Invalid state redirects cleanly to error query
    const badStateRes = await app.request(
      `/api/auth/google/callback?code=abc&state=wrong-state`,
      { headers: { Cookie: stateCookie } },
    );
    expect(badStateRes.status).toBe(302);
    expect(badStateRes.headers.get("location")).toBe(
      `${ORIGIN}/?auth_error=google_state_invalid`,
    );

    // 4. Valid callback creates passwordless user (hasPassword=false)
    const cbRes = await app.request(
      `/api/auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: stateCookie } },
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe(`${ORIGIN}/`);
    const setCookies = cbRes.headers.getSetCookie();
    const sessionPair =
      setCookies
        .find((c) => c.startsWith("ft_session="))
        ?.split(";")[0] ?? "";
    expect(sessionPair).toContain("ft_session=");

    const meRes = await app.request("/api/me", { headers: { Cookie: sessionPair } });
    expect(meRes.status).toBe(200);
    const me = MeResponseSchema.parse(await meRes.json());
    expect(me.user.email).toBe("oauth-new@example.com");
    expect(me.user.hasPassword).toBe(false);
    expect(me.needsOnboarding).toBe(true);

    // 5. Password login fails with 401 on passwordless account
    const pwLoginRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "oauth-new@example.com",
        password: "some-random-password",
      }),
    });
    expect(pwLoginRes.status).toBe(401);

    // 6. Enable 2FA on passwordless user -> next Google sign-in MUST require MFA
    const setupRes = await app.request("/api/auth/2fa/setup", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: sessionPair },
    });
    const setup = TotpSetupResponseSchema.parse(await setupRes.json());
    const setupTotpCode = generateTotpCode(setup.secret, currentNow);
    const verifyRes = await app.request("/api/auth/2fa/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: sessionPair,
      },
      body: JSON.stringify({ code: setupTotpCode }),
    });
    expect(verifyRes.status).toBe(200);

    const startRes2 = await app.request("/api/auth/google/start");
    const state2 = new URL(startRes2.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const stateCookie2 = extractCookieHeader(startRes2);
    mockProfile = {
      sub: "google-sub-123",
      email: "oauth-new@example.com",
      emailVerified: true,
    };
    const mfaCbRes = await app.request(
      `/api/auth/google/callback?code=valid-code-2&state=${encodeURIComponent(state2)}`,
      { headers: { Cookie: stateCookie2 } },
    );
    expect(mfaCbRes.status).toBe(302);
    expect(mfaCbRes.headers.get("location")).toBe(`${ORIGIN}/?auth=google_mfa`);
    const mfaCookie =
      mfaCbRes.headers
        .getSetCookie()
        .find((c) => c.startsWith("pm_oauth_mfa="))
        ?.split(";")[0] ?? "";
    expect(mfaCookie).toContain("pm_oauth_mfa=");

    // Advance one 30s step so MFA login uses a fresh TOTP code
    currentNow += 30_000;
    const mfaTotpCode = generateTotpCode(setup.secret, currentNow);
    const mfaVerifyRes = await app.request("/api/auth/google/mfa", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: mfaCookie,
      },
      body: JSON.stringify({ totpCode: mfaTotpCode }),
    });
    expect(mfaVerifyRes.status).toBe(200);
    const mfaSessionPair =
      mfaVerifyRes.headers
        .getSetCookie()
        .find((c) => c.startsWith("ft_session="))
        ?.split(";")[0] ?? "";
    expect(mfaSessionPair).toContain("ft_session=");

    // 7. Passwordless user can disable 2FA with a fresh TOTP code and no password
    const replayDisableRes = await app.request("/api/auth/2fa/disable", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: mfaSessionPair,
      },
      body: JSON.stringify({ totpCode: mfaTotpCode }),
    });
    expect(replayDisableRes.status).toBe(401);

    currentNow += 30_000;
    const disableTotpCode = generateTotpCode(setup.secret, currentNow);
    const disableRes = await app.request("/api/auth/2fa/disable", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: mfaSessionPair,
      },
      body: JSON.stringify({ totpCode: disableTotpCode }),
    });
    expect(disableRes.status).toBe(200);

    // 8. Rejects linking a different Google sub to an already-linked email
    const startConflict = await app.request("/api/auth/google/start");
    const stateConflict =
      new URL(startConflict.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const stateCookieConflict = extractCookieHeader(startConflict);
    mockProfile = {
      sub: "google-sub-attacker",
      email: "oauth-new@example.com",
      emailVerified: true,
    };
    const conflictCbRes = await app.request(
      `/api/auth/google/callback?code=valid-code-conflict&state=${encodeURIComponent(stateConflict)}`,
      { headers: { Cookie: stateCookieConflict } },
    );
    expect(conflictCbRes.status).toBe(302);
    expect(conflictCbRes.headers.get("location")).toBe(
      `${ORIGIN}/?auth_error=google_conflict`,
    );

    // 9. Rejects auto-linking Google OAuth to an existing password account
    await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "existing@example.com",
        password: "strong-existing-passphrase",
      }),
    });
    const startRes3 = await app.request("/api/auth/google/start");
    const state3 = new URL(startRes3.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const stateCookie3 = extractCookieHeader(startRes3);
    mockProfile = {
      sub: "google-sub-existing",
      email: "existing@example.com",
      emailVerified: true,
    };
    const linkCbRes = await app.request(
      `/api/auth/google/callback?code=valid-code-3&state=${encodeURIComponent(state3)}`,
      { headers: { Cookie: stateCookie3 } },
    );
    expect(linkCbRes.status).toBe(302);
    expect(linkCbRes.headers.get("location")).toBe(
      `${ORIGIN}/?auth_error=google_email_exists`,
    );
  });

  it("enforces no-store API headers, ignores spoofed CF-Connecting-IP by default, and protects pm_oauth_mfa CSRF", async () => {
    const authRepo = createMemoryAuthRepo();
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      auth: {
        authRepo,
        frontendOrigin: ORIGIN,
        cookieSecure: false,
        sessionTtlHours: 168,
        totpEncryptionKey: KEY,
        trustCfHeader: false,
        rateLimitMax: { login: 2 },
      },
    });

    const regRes = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "headers@example.com",
        password: "strong-passphrase-123",
      }),
    });
    const cookie = extractCookieHeader(regRes);

    const meRes = await app.request("/api/me", { headers: { Cookie: cookie } });
    expect(meRes.headers.get("cache-control")).toBe("no-store");
    expect(meRes.headers.get("pragma")).toBe("no-cache");

    // Spoofing CF-Connecting-IP with different IPs must NOT bypass X-Forwarded-For rate limit.
    for (let i = 0; i < 2; i += 1) {
      const res = await app.request("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: ORIGIN,
          "X-Forwarded-For": "203.0.113.10",
          "CF-Connecting-IP": `198.51.100.${i + 1}`,
        },
        body: JSON.stringify({ email: "victim@example.com", password: "wrong" }),
      });
      expect(res.status).toBe(401);
    }
    const blockedRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        "X-Forwarded-For": "203.0.113.10",
        "CF-Connecting-IP": "198.51.100.99",
      },
      body: JSON.stringify({ email: "victim@example.com", password: "wrong" }),
    });
    expect(blockedRes.status).toBe(429);

    // State-changing request bearing pm_oauth_mfa cookie without Origin/Referer is rejected.
    const csrfMfaRes = await app.request("/api/auth/google/mfa", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: "pm_oauth_mfa=fake-cookie",
      },
      body: JSON.stringify({ totpCode: "123456" }),
    });
    expect(csrfMfaRes.status).toBe(403);
    expect(ApiErrorResponseSchema.parse(await csrfMfaRes.json()).error.code).toBe(
      "ORIGIN_REQUIRED",
    );
  });

  it("supports anti-enumerating password reset, single-use token, full session revocation, and preserves 2FA", async () => {
    let currentNow = 1_766_827_200_000;
    const authRepo = createMemoryAuthRepo();
    const sentResets: Array<{ to: string; resetUrl: string }> = [];
    const sentOAuthNotices: Array<{ to: string; loginUrl: string }> = [];
    const mailer: PasswordResetMailer = {
      async sendPasswordResetEmail(input) {
        sentResets.push({ to: input.to, resetUrl: input.resetUrl });
      },
      async sendOAuthOnlyRecoveryNotice(input) {
        sentOAuthNotices.push({ to: input.to, loginUrl: input.loginUrl });
      },
    };

    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      auth: {
        authRepo,
        mailer,
        frontendOrigin: ORIGIN,
        cookieSecure: false,
        sessionTtlHours: 168,
        totpEncryptionKey: KEY,
        now: () => currentNow,
        rateLimitMax: { forgotPassword: 10 },
      },
    });

    const providersRes = await app.request("/api/auth/providers");
    expect(AuthProvidersResponseSchema.parse(await providersRes.json())).toEqual({
      google: false,
      passwordReset: true,
    });

    // Register password user and enable 2FA
    const regRes = await app.request("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "recover@example.com",
        password: "initial-strong-password",
      }),
    });
    const sessionCookie = extractCookieHeader(regRes);

    // Password-less setup rejected for password accounts
    const missingPwSetup = await app.request("/api/auth/2fa/setup", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: sessionCookie },
    });
    expect(missingPwSetup.status).toBe(400);

    const setupRes = await app.request("/api/auth/2fa/setup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: sessionCookie,
      },
      body: JSON.stringify({ password: "initial-strong-password" }),
    });
    const setup = TotpSetupResponseSchema.parse(await setupRes.json());
    await app.request("/api/auth/2fa/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: sessionCookie,
      },
      body: JSON.stringify({ code: generateTotpCode(setup.secret, currentNow) }),
    });

    // Create Google-only user directly in memory repo
    await authRepo.findOrCreateGoogleUser({
      providerUserId: "sub-only-google",
      email: "google-only@example.com",
    });

    // 1. Unknown email -> identical 200 OK, zero emails sent
    const unknownRes = await app.request("/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ email: "nobody@example.com" }),
    });
    expect(unknownRes.status).toBe(200);
    expect(OkResponseSchema.parse(await unknownRes.json())).toEqual({ ok: true });
    expect(sentResets).toHaveLength(0);
    expect(sentOAuthNotices).toHaveLength(0);

    // 2. Google-only email -> identical 200 OK, sends Google sign-in guidance
    const oauthForgotRes = await app.request("/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ email: "google-only@example.com" }),
    });
    expect(oauthForgotRes.status).toBe(200);
    expect(sentOAuthNotices).toHaveLength(1);
    expect(sentResets).toHaveLength(0);

    // 3. Password user -> sends #token= fragment URL
    const pwForgotRes = await app.request("/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ email: "recover@example.com" }),
    });
    expect(pwForgotRes.status).toBe(200);
    expect(sentResets).toHaveLength(1);
    const resetUrl = sentResets[0]?.resetUrl ?? "";
    expect(resetUrl).toContain("/reset-password#token=");
    const rawToken = decodeURIComponent(resetUrl.split("#token=")[1] ?? "");

    // 4. Expired token rejected
    currentNow += 31 * 60 * 1000;
    const expiredRes = await app.request("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        token: rawToken,
        newPassword: "brand-new-strong-password",
      }),
    });
    expect(expiredRes.status).toBe(400);

    // Request a fresh token and consume it within 30 minutes
    const pwForgotRes2 = await app.request("/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({ email: "recover@example.com" }),
    });
    expect(pwForgotRes2.status).toBe(200);
    const rawToken2 = decodeURIComponent(
      (sentResets[1]?.resetUrl ?? "").split("#token=")[1] ?? "",
    );

    const resetOkRes = await app.request("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        token: rawToken2,
        newPassword: "brand-new-strong-password",
      }),
    });
    expect(resetOkRes.status).toBe(200);

    // Single-use replay rejected
    const replayResetRes = await app.request("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        token: rawToken2,
        newPassword: "third-strong-password",
      }),
    });
    expect(replayResetRes.status).toBe(400);

    // ALL existing sessions are revoked
    const oldSessionMe = await app.request("/api/me", {
      headers: { Cookie: sessionCookie },
    });
    expect(oldSessionMe.status).toBe(401);

    // Next login with new password STILL requires TOTP 2FA!
    const nextLoginChallenge = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({
        email: "recover@example.com",
        password: "brand-new-strong-password",
      }),
    });
    expect(nextLoginChallenge.status).toBe(200);
    expect(LoginResponseSchema.parse(await nextLoginChallenge.json()).status).toBe(
      "mfa_required",
    );
  });

  it("manages sessions, rotates session on password change, regenerates recovery codes, and gates stale Google-only delete", async () => {
    let currentNow = 1_766_827_200_000;
    const authRepo = createMemoryAuthRepo();
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      auth: {
        authRepo,
        frontendOrigin: ORIGIN,
        cookieSecure: false,
        sessionTtlHours: 168,
        totpEncryptionKey: KEY,
        now: () => currentNow,
      },
    });

    const regRes = await app.request("/api/auth/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        "User-Agent": "Mozilla/5.0 (Macintosh) Chrome/130.0",
        "X-Forwarded-For": "203.0.113.42",
      },
      body: JSON.stringify({
        email: "sessions@example.com",
        password: "initial-strong-password",
      }),
    });
    const cookie1 = extractCookieHeader(regRes);

    const login2Res = await app.request("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        "User-Agent": "Mozilla/5.0 (iPhone) Safari/604.1",
        "X-Forwarded-For": "198.51.100.77",
      },
      body: JSON.stringify({
        email: "sessions@example.com",
        password: "initial-strong-password",
      }),
    });
    const cookie2 = extractCookieHeader(login2Res);

    const sessionsRes = await app.request("/api/me/sessions", {
      headers: { Cookie: cookie2 },
    });
    expect(sessionsRes.status).toBe(200);
    const sessionsList = SessionsListResponseSchema.parse(await sessionsRes.json());
    expect(sessionsList.sessions).toHaveLength(2);
    expect(sessionsList.sessions.some((s) => s.ipHint === "203.0.113.0/24")).toBe(true);
    expect(sessionsList.sessions.some((s) => s.isCurrent)).toBe(true);

    // Revoke other devices from cookie2
    const revokeRes = await app.request("/api/me/sessions/revoke-others", {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: cookie2 },
    });
    expect(revokeRes.status).toBe(200);
    expect(RevokeSessionsResponseSchema.parse(await revokeRes.json()).revokedCount).toBe(1);
    expect((await app.request("/api/me", { headers: { Cookie: cookie1 } })).status).toBe(401);

    // Enable 2FA & regenerate recovery codes
    const setupRes = await app.request("/api/auth/2fa/setup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie2,
      },
      body: JSON.stringify({ password: "initial-strong-password" }),
    });
    const setup = TotpSetupResponseSchema.parse(await setupRes.json());
    await app.request("/api/auth/2fa/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie2,
      },
      body: JSON.stringify({ code: generateTotpCode(setup.secret, currentNow) }),
    });

    currentNow += 30_000;
    const regenRes = await app.request("/api/auth/2fa/recovery-codes/regenerate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie2,
      },
      body: JSON.stringify({
        password: "initial-strong-password",
        totpCode: generateTotpCode(setup.secret, currentNow),
      }),
    });
    expect(regenRes.status).toBe(200);
    expect(
      TotpRegenerateRecoveryCodesResponseSchema.parse(await regenRes.json())
        .recoveryCodes,
    ).toHaveLength(8);

    // Change password rotates current session cookie
    currentNow += 30_000;
    const pwRes = await app.request("/api/me/password", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie2,
      },
      body: JSON.stringify({
        currentPassword: "initial-strong-password",
        newPassword: "rotated-strong-password",
        totpCode: generateTotpCode(setup.secret, currentNow),
      }),
    });
    expect(pwRes.status).toBe(200);
    const rotatedCookie = extractCookieHeader(pwRes);
    expect(rotatedCookie).not.toBe(cookie2);
    expect((await app.request("/api/me", { headers: { Cookie: cookie2 } })).status).toBe(401);
    expect((await app.request("/api/me", { headers: { Cookie: rotatedCookie } })).status).toBe(200);

    const eventsRes = await app.request("/api/me/security-events", {
      headers: { Cookie: rotatedCookie },
    });
    const eventsBody = SecurityEventsListResponseSchema.parse(await eventsRes.json());
    expect(eventsBody.events.some((e) => e.eventType === "password_changed")).toBe(true);
    expect(eventsBody.events.some((e) => e.eventType === "recovery_codes_regenerated")).toBe(true);
    expect(eventsBody.events.some((e) => e.eventType === "sessions_revoked")).toBe(true);

    // Stale Google-only session is blocked from deleting without fresh re-auth
    const { user: oauthUser } = await authRepo.findOrCreateGoogleUser({
      providerUserId: "sub-delete-check",
      email: "del-oauth@example.com",
    });
    const staleRaw = "s".repeat(44);
    const staleHash = (await import("../lib/crypto.js")).hashSessionToken(staleRaw);
    await authRepo.createSession({
      idHash: staleHash,
      userId: oauthUser.id,
      expiresAt: new Date(currentNow + 86_400_000),
      authTime: new Date(currentNow - 20 * 60 * 1000),
    });
    const staleDeleteRes = await app.request("/api/me", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: `ft_session=${staleRaw}`,
      },
      body: JSON.stringify({ confirmEmail: "del-oauth@example.com" }),
    });
    expect(staleDeleteRes.status).toBe(403);
    expect(ApiErrorResponseSchema.parse(await staleDeleteRes.json()).error.code).toBe(
      "REAUTH_REQUIRED",
    );

    await authRepo.updateSessionAuthTime?.(staleHash, new Date(currentNow));
    const freshDeleteRes = await app.request("/api/me", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: `ft_session=${staleRaw}`,
      },
      body: JSON.stringify({ confirmEmail: "del-oauth@example.com" }),
    });
    expect(freshDeleteRes.status).toBe(200);
  });
});
