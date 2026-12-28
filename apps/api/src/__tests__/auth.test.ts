import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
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
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      users.set(user.id, user);
      return user;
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
    const fixedNow = 1_766_827_200_000;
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
        now: () => fixedNow,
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
    const totpCode = generateTotpCode(setup.secret, fixedNow);

    const verifyRes = await app.request("/api/auth/2fa/verify", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({ code: totpCode }),
    });
    expect(verifyRes.status).toBe(200);
    const verified = TotpVerifyResponseSchema.parse(await verifyRes.json());
    expect(verified.recoveryCodes).toHaveLength(8);
    const recoveryCode = verified.recoveryCodes?.[0] ?? "";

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

    const disableRes = await app.request("/api/auth/2fa/disable", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: nextCookie,
      },
      body: JSON.stringify({
        password: "strong-passphrase-123",
        totpCode,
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
});
