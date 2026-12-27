import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
  DashboardSummaryResponseSchema,
  HealthResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  OnboardingCompleteResponseSchema,
} from "@finance-tracker/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { createPgAuthRepository } from "../db/auth-repository.js";
import { createPgDashboardRepository } from "../db/dashboard-repository.js";
import { createPgLedgerRepository } from "../db/ledger-repository.js";
import { createPgOnboardingRepository } from "../db/onboarding-repository.js";
import {
  checkDatabaseHealth,
  createDatabasePool,
  type DatabasePool,
} from "../db/pool.js";
import { createPgSlice5Repository } from "../db/slice5-repository.js";
import { deriveEncryptionKey } from "../lib/crypto.js";
import type { Logger } from "../lib/logger.js";

const INTEGRATION_DATABASE_URL = process.env.INTEGRATION_DATABASE_URL;
const ORIGIN = "http://localhost:5173";

function createSilentLogger(): Logger {
  return {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  };
}

function extractSessionCookie(response: Response): string {
  const setCookie = response.headers.get("set-cookie") ?? "";
  const cookiePair = setCookie.split(";")[0]?.trim() ?? "";
  if (!cookiePair.startsWith("ft_session=")) {
    throw new Error("Expected ft_session cookie in Set-Cookie header");
  }
  return cookiePair;
}

describe.skipIf(!INTEGRATION_DATABASE_URL)(
  "PostgreSQL integration (auth, onboarding, dashboard)",
  () => {
    let pool: DatabasePool;
    let app: ReturnType<typeof createApp>;
    const testEmail = `ci-integration-${randomUUID()}@example.test`;
    const testPassword = "correct horse battery staple 42";
    let sessionCookie = "";

    beforeAll(() => {
      if (!INTEGRATION_DATABASE_URL) {
        return;
      }
      pool = createDatabasePool({
        DATABASE_URL: INTEGRATION_DATABASE_URL,
        DATABASE_SSL: process.env.DATABASE_SSL === "true",
        DATABASE_SSL_REJECT_UNAUTHORIZED: false,
        DATABASE_CA_CERT: undefined,
      });

      app = createApp({
        checkDatabase: () => checkDatabaseHealth(pool),
        logger: createSilentLogger(),
        auth: {
          authRepo: createPgAuthRepository(pool),
          onboardingRepo: createPgOnboardingRepository(pool),
          ledgerRepo: createPgLedgerRepository(pool),
          dashboardRepo: createPgDashboardRepository(pool),
          slice5Repo: createPgSlice5Repository(pool),
          frontendOrigin: ORIGIN,
          cookieSecure: false,
          sessionTtlHours: 24,
          totpEncryptionKey: deriveEncryptionKey(
            "ci-integration-test-key-at-least-32-chars",
          ),
          rateLimitMax: {
            register: 20,
            login: 20,
            twoFactor: 20,
          },
        },
      });
    });

    afterAll(async () => {
      if (!pool) {
        return;
      }
      try {
        await pool.query("DELETE FROM users WHERE lower(email) = lower($1)", [
          testEmail,
        ]);
      } finally {
        await pool.end();
      }
    });

    it("reports connected database health via SELECT 1", async () => {
      const response = await app.request("/api/health");
      expect(response.status).toBe(200);
      const body = HealthResponseSchema.parse(await response.json());
      expect(body.status).toBe("ok");
      expect(body.database.status).toBe("connected");
    });

    it("registers a user, reads /api/me, updates profile, completes onboarding transactionally, and blocks replay", async () => {
      // 1. Register
      const regRes = await app.request("/api/auth/register", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: testEmail,
          password: testPassword,
        }),
      });
      expect(regRes.status).toBe(201);
      sessionCookie = extractSessionCookie(regRes);
      const regBody = MeResponseSchema.parse(await regRes.json());
      expect(regBody.user.email).toBe(testEmail.toLowerCase());
      expect(regBody.needsOnboarding).toBe(true);

      // 2. Fetch /api/me
      const meRes = await app.request("/api/me", {
        headers: { Cookie: sessionCookie },
      });
      expect(meRes.status).toBe(200);
      const meBody = MeResponseSchema.parse(await meRes.json());
      expect(meBody.needsOnboarding).toBe(true);

      // 3. Update profile preferences before onboarding
      const patchRes = await app.request("/api/me", {
        method: "PATCH",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          defaultCurrency: "USD",
          payCycleNextDate: "2027-01-15",
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchBody = MeResponseSchema.parse(await patchRes.json());
      expect(patchBody.user.defaultCurrency).toBe("USD");
      expect(patchBody.user.payCycleNextDate).toBe("2027-01-15");

      // 4. Complete onboarding in a real DB transaction
      const onboardPayload = {
        defaultCurrency: "PHP",
        payCycleNextDate: "2027-01-15",
        account: {
          name: "Main Wallet",
          type: "e_wallet",
          openingBalanceMinor: 4_250_000,
          isLiquid: true,
        },
        recurringBill: {
          name: "Apartment Rent",
          amountMinor: 1_400_000,
          nextDueDate: "2027-01-05",
          remainingInstallments: null,
        },
      };

      const onboardRes = await app.request("/api/onboarding/complete", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(onboardPayload),
      });
      expect(onboardRes.status).toBe(200);
      const onboardBody = OnboardingCompleteResponseSchema.parse(
        await onboardRes.json(),
      );
      expect(onboardBody.needsOnboarding).toBe(false);
      expect(onboardBody.user.defaultCurrency).toBe("PHP");
      expect(onboardBody.account.openingBalanceMinor).toBe(4_250_000);
      expect(onboardBody.recurringBill?.amountMinor).toBe(1_400_000);

      // 5. Reject replay with 409 ONBOARDING_ALREADY_COMPLETED
      const replayRes = await app.request("/api/onboarding/complete", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(onboardPayload),
      });
      expect(replayRes.status).toBe(409);
      const replayErr = ApiErrorResponseSchema.parse(await replayRes.json());
      expect(replayErr.error.code).toBe("ONBOARDING_ALREADY_COMPLETED");

      // 6. Verify Safe-to-Spend math against real SQL rows
      const dashRes = await app.request(
        "/api/dashboard/summary?month=2027-01&asOf=2027-01-01",
        {
          headers: { Cookie: sessionCookie },
        },
      );
      expect(dashRes.status).toBe(200);
      const dashBody = DashboardSummaryResponseSchema.parse(
        await dashRes.json(),
      );
      expect(dashBody.safeToSpend.liquidBalanceMinor).toBe(4_250_000);
      expect(dashBody.safeToSpend.reservedBillsMinor).toBe(1_400_000);
      expect(dashBody.safeToSpend.safeToSpendMinor).toBe(2_850_000);
      expect(dashBody.safeToSpend.dueBillsCount).toBe(1);
    });

    it("authenticates valid credentials and rejects wrong passwords against argon2id hash in Postgres", async () => {
      const badRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: testEmail,
          password: "wrong-password-12345",
        }),
      });
      expect(badRes.status).toBe(401);
      const badErr = ApiErrorResponseSchema.parse(await badRes.json());
      expect(badErr.error.code).toBe("INVALID_CREDENTIALS");

      const okRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: {
          Origin: ORIGIN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: testEmail,
          password: testPassword,
        }),
      });
      expect(okRes.status).toBe(200);
      const okBody = LoginResponseSchema.parse(await okRes.json());
      expect(okBody.status).toBe("authenticated");
      if (okBody.status === "authenticated") {
        expect(okBody.needsOnboarding).toBe(false);
        expect(okBody.user.email).toBe(testEmail.toLowerCase());
      }
    });
  },
);
