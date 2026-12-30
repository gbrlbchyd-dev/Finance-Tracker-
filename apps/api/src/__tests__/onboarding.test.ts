import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
  OnboardingCompleteResponseSchema,
} from "@finance-tracker/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type { AuthRepository, UserRecord } from "../lib/auth-types.js";
import { deriveEncryptionKey } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import type { OnboardingRepository } from "../lib/onboarding-types.js";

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

function createHarness() {
  const users = new Map<string, UserRecord>();
  const sessions = new Map<string, { userId: string; expiresAt: string }>();

  const authRepo: AuthRepository = {
    async createUser({ email, passwordHash }) {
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
    async findOrCreateGoogleUser({ email }) {
      const normalized = email.toLowerCase();
      for (const existing of users.values()) {
        if (existing.email.toLowerCase() === normalized) {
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
      return { user, isNew: true };
    },
    async findUserByEmail(email) {
      for (const user of users.values()) {
        if (user.email.toLowerCase() === email.toLowerCase()) return user;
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
      const s = sessions.get(idHash);
      if (!s) return null;
      const user = users.get(s.userId);
      if (!user) return null;
      return { sessionIdHash: idHash, expiresAt: s.expiresAt, user };
    },
    async deleteSession(idHash) {
      sessions.delete(idHash);
    },
    async setPendingTotpSecret() {},
    async enableTotpWithRecoveryCodes() {},
    async listUnusedRecoveryCodes() {
      return [];
    },
    async markRecoveryCodeUsed() {
      return false;
    },
    async consumeTotpStep() {
      return true;
    },
    async disableTotp() {},
    async updateUserProfile() {
      return null;
    },
  };

  const onboardingRepo: OnboardingRepository = {
    async completeOnboarding(input) {
      const user = users.get(input.userId);
      if (!user) {
        throw new AppError({
          statusCode: 404,
          code: "USER_NOT_FOUND",
          message: "Account not found.",
        });
      }
      if (user.onboardingCompletedAt !== null) {
        throw new AppError({
          statusCode: 409,
          code: "ONBOARDING_ALREADY_COMPLETED",
          message: "Your setup is already complete.",
        });
      }

      const nowIso = new Date().toISOString();
      user.defaultCurrency = input.defaultCurrency;
      user.payCycleNextDate = input.payCycleNextDate;
      user.onboardingCompletedAt = nowIso;
      user.updatedAt = nowIso;

      const account = {
        id: randomUUID(),
        name: input.account.name,
        type: input.account.type,
        currency: input.account.currency,
        openingBalanceMinor: input.account.openingBalanceMinor,
        isLiquid: input.account.isLiquid,
      };

      const recurringBill = input.recurringBill
        ? {
            id: randomUUID(),
            accountId: account.id,
            name: input.recurringBill.name,
            currency: input.defaultCurrency,
            amountMinor: input.recurringBill.amountMinor,
            dueDay: input.recurringBill.dueDay,
            nextDueDate: input.recurringBill.nextDueDate,
            remainingInstallments: input.recurringBill.remainingInstallments,
            status: "active" as const,
          }
        : null;

      return { user, account, recurringBill };
    },
  };

  const app = createApp({
    checkDatabase: async () => ({ status: "connected", latencyMs: 3 }),
    logger: createTestLogger(),
    auth: {
      authRepo,
      onboardingRepo,
      frontendOrigin: ORIGIN,
      cookieSecure: false,
      sessionTtlHours: 168,
      totpEncryptionKey: KEY,
    },
  });

  return { app };
}

async function registerAndCookie(app: ReturnType<typeof createApp>, email: string) {
  const res = await app.request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ email, password: "safe-onboarding-passphrase" }),
  });
  const setCookie = res.headers.get("set-cookie") ?? "";
  return setCookie.split(";")[0] ?? "";
}

describe("POST /api/onboarding/complete", () => {
  it("requires authentication and blocks cross-origin CSRF", async () => {
    const { app } = createHarness();

    const unauthRes = await app.request("/api/onboarding/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ORIGIN },
      body: JSON.stringify({}),
    });
    expect(unauthRes.status).toBe(401);

    const cookie = await registerAndCookie(app, "csrf@example.com");
    const csrfRes = await app.request("/api/onboarding/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
        Cookie: cookie,
      },
      body: JSON.stringify({}),
    });
    expect(csrfRes.status).toBe(403);
  });

  it("completes 3-step setup atomically with an optional recurring bill and rejects double submission", async () => {
    const { app } = createHarness();
    const cookie = await registerAndCookie(app, "first@example.com");

    const res = await app.request("/api/onboarding/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({
        defaultCurrency: "php",
        payCycleNextDate: "2027-01-15",
        account: {
          name: "GCash",
          type: "e_wallet",
          openingBalanceMinor: 500000,
        },
        recurringBill: {
          name: "Fiber Internet",
          amountMinor: 169900,
          nextDueDate: "2027-01-05",
          remainingInstallments: 12,
        },
      }),
    });
    expect(res.status).toBe(200);
    const body = OnboardingCompleteResponseSchema.parse(await res.json());
    expect(body.needsOnboarding).toBe(false);
    expect(body.user.defaultCurrency).toBe("PHP");
    expect(body.user.payCycleNextDate).toBe("2027-01-15");
    expect(body.account.isLiquid).toBe(true);
    expect(body.recurringBill?.dueDay).toBe(5);
    expect(body.recurringBill?.accountId).toBe(body.account.id);

    const repeatRes = await app.request("/api/onboarding/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({
        defaultCurrency: "PHP",
        payCycleNextDate: "2027-01-15",
        account: {
          name: "Duplicate",
          type: "cash",
          openingBalanceMinor: 0,
        },
      }),
    });
    expect(repeatRes.status).toBe(409);
    expect(ApiErrorResponseSchema.parse(await repeatRes.json()).error.code).toBe(
      "ONBOARDING_ALREADY_COMPLETED",
    );
  });

  it("allows skipping the recurring bill and defaults credit accounts to non-liquid", async () => {
    const { app } = createHarness();
    const cookie = await registerAndCookie(app, "skip@example.com");

    const res = await app.request("/api/onboarding/complete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
        Cookie: cookie,
      },
      body: JSON.stringify({
        defaultCurrency: "JPY",
        payCycleNextDate: "2027-01-25",
        account: {
          name: "Credit Card",
          type: "credit",
          openingBalanceMinor: -12000,
        },
        recurringBill: null,
      }),
    });
    expect(res.status).toBe(200);
    const body = OnboardingCompleteResponseSchema.parse(await res.json());
    expect(body.account.isLiquid).toBe(false);
    expect(body.account.currency).toBe("JPY");
    expect(body.recurringBill).toBeNull();
  });
});
