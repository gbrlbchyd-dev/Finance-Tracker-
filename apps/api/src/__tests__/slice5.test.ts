import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
  BudgetResponseSchema,
  BudgetsListResponseSchema,
  ExportJsonResponseSchema,
  computeBudgetMetrics,
  getPreviousMonth,
  type Budget,
  type Category,
} from "@finance-tracker/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type { AuthRepository, UserRecord } from "../lib/auth-types.js";
import { deriveEncryptionKey } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";
import type { Logger } from "../lib/logger.js";
import type { Slice5Repository } from "../lib/slice5-types.js";

const ORIGIN = "http://localhost:5173";
const KEY = deriveEncryptionKey("test-totp-key-that-is-at-least-32-chars-long");
const FIXED_NOW_MS = Date.parse("2026-12-27T08:00:00.000Z");

function createTestLogger(): Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function createHarness(options?: { exportRateLimitMax?: number }) {
  const users = new Map<string, UserRecord>();
  const sessions = new Map<string, { userId: string; expiresAt: string }>();
  const categories = new Map<string, Category & { userId: string }>();
  const budgets = new Map<
    string,
    {
      id: string;
      userId: string;
      categoryId: string;
      month: string;
      currency: string;
      limitMinor: number;
      rollover: boolean;
    }
  >();
  const expenseSpend = new Map<string, number>(); // key: userId:categoryId:month
  const extraTxNote: string[] = [];

  const authRepo: AuthRepository = {
    async createUser({ email, passwordHash }) {
      const nowIso = new Date(FIXED_NOW_MS).toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email,
        passwordHash,
        defaultCurrency: "PHP",
        payCycleNextDate: "2027-01-15",
        onboardingCompletedAt: nowIso,
        totpSecretEncrypted: "enc:secret:must-never-leak",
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
      const nowIso = new Date(FIXED_NOW_MS).toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email: normalized,
        passwordHash: null,
        defaultCurrency: "PHP",
        payCycleNextDate: "2027-01-15",
        onboardingCompletedAt: nowIso,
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
      return (
        [...users.values()].find(
          (u) => u.email.toLowerCase() === email.toLowerCase(),
        ) ?? null
      );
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

  const toBudget = (row: {
    id: string;
    userId: string;
    categoryId: string;
    month: string;
    currency: string;
    limitMinor: number;
    rollover: boolean;
  }): Budget => {
    const cat = categories.get(row.categoryId);
    const prevMonth = getPreviousMonth(row.month);
    const prev = [...budgets.values()].find(
      (b) =>
        b.userId === row.userId &&
        b.categoryId === row.categoryId &&
        b.month === prevMonth &&
        b.currency === row.currency,
    );
    const spentMinor =
      expenseSpend.get(`${row.userId}:${row.categoryId}:${row.month}`) ?? 0;
    const prevSpentMinor =
      expenseSpend.get(`${row.userId}:${row.categoryId}:${prevMonth}`) ?? 0;

    const metrics = computeBudgetMetrics({
      limitMinor: row.limitMinor,
      spentMinor,
      prevLimitMinor: prev?.limitMinor ?? null,
      prevSpentMinor,
      rollover: row.rollover,
    });

    return {
      id: row.id,
      categoryId: row.categoryId,
      categoryName: cat?.name ?? "Unknown",
      month: row.month,
      currency: row.currency,
      limitMinor: row.limitMinor,
      rollover: row.rollover,
      spentMinor,
      carryoverMinor: metrics.carryoverMinor,
      effectiveLimitMinor: metrics.effectiveLimitMinor,
      remainingMinor: metrics.remainingMinor,
      utilizationPct: metrics.utilizationPct,
    };
  };

  const slice5Repo: Slice5Repository = {
    async listBudgets(userId, month) {
      const user = users.get(userId);
      if (!user) {
        throw new AppError({
          statusCode: 404,
          code: "USER_NOT_FOUND",
          message: "Not found",
        });
      }
      const rows = [...budgets.values()]
        .filter((b) => b.userId === userId && b.month === month)
        .map(toBudget);
      const primaryRows = rows.filter((b) => b.currency === user.defaultCurrency);
      return {
        month,
        currency: user.defaultCurrency,
        totalLimitMinor: primaryRows.reduce((sum, b) => sum + b.effectiveLimitMinor, 0),
        totalSpentMinor: primaryRows.reduce((sum, b) => sum + b.spentMinor, 0),
        budgets: rows,
      };
    },
    async createBudget(input) {
      const user = users.get(input.userId);
      const cat = categories.get(input.categoryId);
      if (!cat || cat.userId !== input.userId) {
        throw new AppError({
          statusCode: 404,
          code: "CATEGORY_NOT_FOUND",
          message: "The selected category was not found.",
        });
      }
      if (cat.kind !== "expense") {
        throw new AppError({
          statusCode: 400,
          code: "CATEGORY_KIND_MISMATCH",
          message: "Budgets can only be set on expense categories.",
        });
      }
      const duplicate = [...budgets.values()].find(
        (b) =>
          b.userId === input.userId &&
          b.categoryId === input.categoryId &&
          b.month === input.month,
      );
      if (duplicate) {
        throw new AppError({
          statusCode: 409,
          code: "BUDGET_EXISTS",
          message: "A budget already exists for that category and month.",
        });
      }
      const row = {
        id: randomUUID(),
        ...input,
        currency: input.currency ?? user?.defaultCurrency ?? "PHP",
      };
      budgets.set(row.id, row);
      return toBudget(row);
    },
    async updateBudget(input) {
      const row = budgets.get(input.budgetId);
      if (!row || row.userId !== input.userId) return null;
      if (input.limitMinor !== undefined) row.limitMinor = input.limitMinor;
      if (input.rollover !== undefined) row.rollover = input.rollover;
      return toBudget(row);
    },
    async deleteBudget(userId, budgetId) {
      const row = budgets.get(budgetId);
      if (!row || row.userId !== userId) return false;
      budgets.delete(budgetId);
      return true;
    },
    async getExportSnapshot(userId, exportedAtIso) {
      const user = users.get(userId);
      if (!user) {
        throw new AppError({
          statusCode: 404,
          code: "USER_NOT_FOUND",
          message: "Not found",
        });
      }
      const userCats = [...categories.values()]
        .filter((c) => c.userId === userId)
        .map(({ id, name, kind }) => ({ id, name, kind }));
      const userBudgets = [...budgets.values()]
        .filter((b) => b.userId === userId)
        .map((b) => ({
          id: b.id,
          categoryId: b.categoryId,
          categoryName: categories.get(b.categoryId)?.name ?? "Unknown",
          month: b.month,
          currency: b.currency,
          limitMinor: b.limitMinor,
          rollover: b.rollover,
        }));
      const note = extraTxNote[0] ?? "Groceries";
      const txId = randomUUID();
      const accId = randomUUID();
      return {
        version: 1,
        exportedAt: exportedAtIso,
        profile: {
          id: user.id,
          email: user.email,
          defaultCurrency: user.defaultCurrency,
          payCycleNextDate: user.payCycleNextDate,
          totpEnabled: user.totpEnabled,
          onboardingCompletedAt: user.onboardingCompletedAt,
          createdAt: user.createdAt,
        },
        accounts: [
          {
            id: accId,
            name: "GCash",
            type: "e_wallet",
            currency: "PHP",
            openingBalanceMinor: 500_000,
            currentBalanceMinor: 485_000,
            isLiquid: true,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
          },
        ],
        categories: userCats,
        transactions: [
          {
            id: txId,
            accountId: accId,
            accountName: "GCash",
            accountCurrency: "PHP",
            categoryId: userCats[0]?.id ?? null,
            categoryName: userCats[0]?.name ?? null,
            type: "expense",
            amountMinor: 15_000,
            occurredOn: "2026-12-20",
            note,
            transferPairId: null,
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
          },
        ],
        recurringBills: [],
        budgets: userBudgets,
      };
    },
  };

  const app = createApp({
    checkDatabase: async () => ({ status: "connected", latencyMs: 1 }),
    logger: createTestLogger(),
    auth: {
      authRepo,
      slice5Repo,
      frontendOrigin: ORIGIN,
      cookieSecure: false,
      sessionTtlHours: 24,
      totpEncryptionKey: KEY,
      now: () => FIXED_NOW_MS,
      rateLimitMax:
        options?.exportRateLimitMax !== undefined
          ? { export: options.exportRateLimitMax }
          : undefined,
    },
  });

  async function registerAndGetCookie(email: string): Promise<{
    cookie: string;
    userId: string;
  }> {
    const res = await app.request("/api/auth/register", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        password: "correct horse battery staple",
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { user: { id: string } };
    const setCookie = res.headers.get("set-cookie");
    return {
      cookie: setCookie?.split(";")[0] ?? "",
      userId: body.user.id,
    };
  }

  function seedCategory(
    userId: string,
    name: string,
    kind: Category["kind"] = "expense",
  ): Category {
    const cat = { id: randomUUID(), userId, name, kind };
    categories.set(cat.id, cat);
    return cat;
  }

  return { app, registerAndGetCookie, seedCategory, expenseSpend, extraTxNote };
}

describe("Slice 5 budgets, export, and security headers", () => {
  it("requires authentication for budgets and exports", async () => {
    const { app } = createHarness();
    expect((await app.request("/api/budgets")).status).toBe(401);
    expect((await app.request("/api/export/json")).status).toBe(401);
    expect((await app.request("/api/export/csv")).status).toBe(401);
  });

  it("handles budget CRUD, rollover math, duplicate 409, income rejection, and IDOR 404", async () => {
    const { app, registerAndGetCookie, seedCategory, expenseSpend } =
      createHarness();
    const alice = await registerAndGetCookie("alice-b@example.com");
    const bob = await registerAndGetCookie("bob-b@example.com");
    const food = seedCategory(alice.userId, "Food", "expense");
    const salary = seedCategory(alice.userId, "Salary", "income");

    // Reject income category
    const badCat = await app.request("/api/budgets", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        categoryId: salary.id,
        month: "2026-12",
        limitMinor: 500_000,
      }),
    });
    expect(badCat.status).toBe(400);
    expect(ApiErrorResponseSchema.parse(await badCat.json()).error.code).toBe(
      "CATEGORY_KIND_MISMATCH",
    );

    // Seed previous month budget + spend (limit 10,000 PHP, spent 6,000 PHP -> +4,000 rollover)
    await app.request("/api/budgets", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        categoryId: food.id,
        month: "2026-11",
        limitMinor: 1_000_000,
        rollover: false,
      }),
    });
    expenseSpend.set(`${alice.userId}:${food.id}:2026-11`, 600_000);
    expenseSpend.set(`${alice.userId}:${food.id}:2026-12`, 700_000);

    // Create December budget with rollover
    const createDec = await app.request("/api/budgets", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        categoryId: food.id,
        month: "2026-12",
        limitMinor: 1_000_000,
        rollover: true,
      }),
    });
    expect(createDec.status).toBe(201);
    const dec = BudgetResponseSchema.parse(await createDec.json()).budget;
    expect(dec.carryoverMinor).toBe(400_000);
    expect(dec.effectiveLimitMinor).toBe(1_400_000);
    expect(dec.remainingMinor).toBe(700_000);
    expect(dec.utilizationPct).toBe(50);

    // Duplicate budget -> 409
    const dup = await app.request("/api/budgets", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        Cookie: alice.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        categoryId: food.id,
        month: "2026-12",
        limitMinor: 500_000,
      }),
    });
    expect(dup.status).toBe(409);

    // Bob cannot update or delete Alice's budget
    const idorPatch = await app.request(`/api/budgets/${dec.id}`, {
      method: "PATCH",
      headers: {
        Origin: ORIGIN,
        Cookie: bob.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ limitMinor: 1 }),
    });
    expect(idorPatch.status).toBe(404);

    // List returns totals
    const listRes = await app.request("/api/budgets?month=2026-12", {
      headers: { Cookie: alice.cookie },
    });
    expect(listRes.status).toBe(200);
    const list = BudgetsListResponseSchema.parse(await listRes.json());
    expect(list.totalLimitMinor).toBe(1_400_000);
    expect(list.totalSpentMinor).toBe(700_000);

    // Delete succeeds
    const del = await app.request(`/api/budgets/${dec.id}`, {
      method: "DELETE",
      headers: { Origin: ORIGIN, Cookie: alice.cookie },
    });
    expect(del.status).toBe(200);
  });

  it("exports secret-free JSON and formula-safe RFC 4180 CSV with hardened headers", async () => {
    const { app, registerAndGetCookie, seedCategory, extraTxNote } =
      createHarness();
    const alice = await registerAndGetCookie("export@example.com");
    seedCategory(alice.userId, "Groceries", "expense");
    extraTxNote.push('=CMD|\' /C calc\'!A0, "quoted"');

    const jsonRes = await app.request("/api/export/json", {
      headers: {
        Cookie: alice.cookie,
        "X-Forwarded-Proto": "https",
      },
    });
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get("content-disposition")).toContain(
      "paymargin-backup-2026-12-27.json",
    );
    expect(jsonRes.headers.get("cache-control")).toBe("no-store");
    expect(jsonRes.headers.get("permissions-policy")).toContain("camera=()");
    expect(jsonRes.headers.get("cross-origin-resource-policy")).toBe(
      "same-site",
    );
    expect(jsonRes.headers.get("strict-transport-security")).toContain(
      "max-age=31536000",
    );

    const rawJsonText = await jsonRes.text();
    expect(rawJsonText).not.toContain("passwordHash");
    expect(rawJsonText).not.toContain("totpSecretEncrypted");
    expect(rawJsonText).not.toContain("must-never-leak");
    const parsedJson = ExportJsonResponseSchema.parse(JSON.parse(rawJsonText));
    expect(parsedJson.version).toBe(1);
    expect(parsedJson.profile.email).toBe("export@example.com");

    const csvRes = await app.request("/api/export/csv?dataset=transactions", {
      headers: { Cookie: alice.cookie },
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csvRes.headers.get("content-disposition")).toContain(
      "paymargin-transactions-2026-12-27.csv",
    );
    const csvText = await csvRes.text();
    // Neutralized formula cell prefixed with single quote and RFC 4180 escaped
    expect(csvText).toContain('"\'=CMD|\' /C calc\'!A0, ""quoted"""');
    expect(csvText).toContain("150.00");

    // Invalid dataset -> 400
    const badCsv = await app.request("/api/export/csv?dataset=secrets", {
      headers: { Cookie: alice.cookie },
    });
    expect(badCsv.status).toBe(400);
  });

  it("rate limits repeated export requests per user", async () => {
    const { app, registerAndGetCookie } = createHarness({
      exportRateLimitMax: 2,
    });
    const alice = await registerAndGetCookie("rate-export@example.com");

    const first = await app.request("/api/export/json", {
      headers: { Cookie: alice.cookie },
    });
    const second = await app.request("/api/export/csv?dataset=transactions", {
      headers: { Cookie: alice.cookie },
    });
    const third = await app.request("/api/export/json", {
      headers: { Cookie: alice.cookie },
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBeTruthy();
    expect(ApiErrorResponseSchema.parse(await third.json()).error.code).toBe(
      "RATE_LIMITED",
    );
  });
});
