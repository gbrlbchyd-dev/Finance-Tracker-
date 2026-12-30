import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
  AuthProvidersResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  TotpSetupResponseSchema,
  TotpVerifyResponseSchema,
} from "@finance-tracker/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type {
  AuthRepository,
  RecoveryCodeRecord,
  UserRecord,
} from "../lib/auth-types.js";
import { deriveEncryptionKey } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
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
  const sessions = new Map<string, { userId: string; expiresAt: string }>();
  const recoveryCodes = new Map<string, Array<RecoveryCodeRecord & { usedAt: string | null }>>();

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
    async createSession({ idHash, userId, expiresAt }) {
      sessions.set(idHash, { userId, expiresAt: expiresAt.toISOString() });
    },
    async findSessionWithUser(idHash) {
      const session = sessions.get(idHash);
      if (!session) return null;
      const user = users.get(session.userId);
      if (!user) return null;
      return { sessionIdHash: idHash, expiresAt: session.expiresAt, user };
    },
    async deleteSession(idHash) {
      sessions.delete(idHash);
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
      headers: { Origin: ORIGIN, Cookie: cookie },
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
    });

    // 2. Start OAuth flow & capture state + encrypted cookie
    const startRes = await app.request("/api/auth/google/start");
    expect(startRes.status).toBe(302);
    const authorizeLocation = startRes.headers.get("location") ?? "";
    expect(authorizeLocation).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    expect(authorizeLocation).toContain("code_challenge_method=S256");
    const authorizeUrl = new URL(authorizeLocation);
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
});
