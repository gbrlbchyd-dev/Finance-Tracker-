import { Hono } from "hono";
import type { DatabaseHealthResult } from "./db/pool.js";
import type { AuthRepository } from "./lib/auth-types.js";
import type { DashboardRepository } from "./lib/dashboard-types.js";
import type { GoogleOAuthOptions } from "./lib/google-oauth.js";
import type { IdempotencyStore } from "./lib/idempotency.js";
import type { LedgerRepository } from "./lib/ledger-types.js";
import type { Logger } from "./lib/logger.js";
import type { PasswordResetMailer } from "./lib/mailer.js";
import type { OnboardingRepository } from "./lib/onboarding-types.js";
import type { Slice5Repository } from "./lib/slice5-types.js";
import { hasBuiltWebApp, registerStaticWebRoutes } from "./lib/static-web.js";
import {
  createCorsMiddleware,
  createOriginGuardMiddleware,
} from "./middleware/cors-csrf.js";
import {
  createErrorHandler,
  createNotFoundHandler,
} from "./middleware/error-handler.js";
import type { RateLimitStore } from "./middleware/rate-limit.js";
import {
  createRequestLoggerMiddleware,
  type AppVariables,
} from "./middleware/request-logger.js";
import { securityHeadersMiddleware } from "./middleware/security-headers.js";
import { createAccountsRoutes } from "./routes/accounts.js";
import { createAuthRoutes } from "./routes/auth.js";
import { createBudgetsRoutes } from "./routes/budgets.js";
import { createCategoriesRoutes } from "./routes/categories.js";
import { createDashboardRoutes } from "./routes/dashboard.js";
import { createExportRoutes } from "./routes/export.js";
import { createHealthRoute } from "./routes/health.js";
import { createMeRoute } from "./routes/me.js";
import { createOnboardingRoutes } from "./routes/onboarding.js";
import { createRecurringBillsRoutes } from "./routes/recurring-bills.js";
import { createTransactionsRoutes } from "./routes/transactions.js";

export interface AuthAppConfig {
  authRepo: AuthRepository;
  onboardingRepo?: OnboardingRepository;
  ledgerRepo?: LedgerRepository;
  dashboardRepo?: DashboardRepository;
  slice5Repo?: Slice5Repository;
  idempotencyStore?: IdempotencyStore;
  rateLimitStore?: RateLimitStore;
  mailer?: PasswordResetMailer;
  trustCfHeader?: boolean;
  frontendOrigin: string;
  additionalAllowedOrigins?: readonly string[];
  cookieSecure: boolean;
  sessionTtlHours: number;
  totpEncryptionKey: Buffer;
  googleOAuth?: GoogleOAuthOptions;
  now?: () => number;
  rateLimitMax?: {
    register?: number;
    login?: number;
    twoFactor?: number;
    forgotPassword?: number;
    resetPassword?: number;
    export?: number;
  };
}

export interface AppDependencies {
  checkDatabase: () => Promise<DatabaseHealthResult>;
  logger: Logger;
  auth?: AuthAppConfig;
  webDistDir?: string;
}

export function createApp(deps: AppDependencies): Hono<{
  Variables: AppVariables;
}> {
  const app = new Hono<{ Variables: AppVariables }>();

  app.use("*", securityHeadersMiddleware);
  app.use("*", createRequestLoggerMiddleware(deps.logger));

  if (deps.auth) {
    const allowedOrigins = [
      deps.auth.frontendOrigin,
      ...(deps.auth.additionalAllowedOrigins ?? []),
    ];
    app.use("/api/*", createCorsMiddleware(allowedOrigins));
    app.use(
      "/api/*",
      createOriginGuardMiddleware({
        allowedOrigin: allowedOrigins,
        cookieSecure: deps.auth.cookieSecure,
      }),
    );
  }

  const serveStaticWeb = hasBuiltWebApp(deps.webDistDir);

  if (!serveStaticWeb) {
    app.get("/", (c) =>
      c.json(
        {
          service: "finance-tracker-api",
          status: "ok",
          health: "/api/health",
        },
        200,
      ),
    );
  }

  app.route(
    "/api/health",
    createHealthRoute({
      checkDatabase: deps.checkDatabase,
      logger: deps.logger,
    }),
  );

  if (deps.auth) {
    app.route(
      "/api/auth",
      createAuthRoutes({
        authRepo: deps.auth.authRepo,
        logger: deps.logger,
        cookieSecure: deps.auth.cookieSecure,
        sessionTtlHours: deps.auth.sessionTtlHours,
        totpEncryptionKey: deps.auth.totpEncryptionKey,
        frontendOrigin: deps.auth.frontendOrigin,
        googleOAuth: deps.auth.googleOAuth,
        mailer: deps.auth.mailer,
        rateLimitStore: deps.auth.rateLimitStore,
        trustCfHeader: deps.auth.trustCfHeader,
        now: deps.auth.now,
        rateLimitMax: deps.auth.rateLimitMax,
      }),
    );
    app.route(
      "/api/me",
      createMeRoute({
        authRepo: deps.auth.authRepo,
        cookieSecure: deps.auth.cookieSecure,
        totpEncryptionKey: deps.auth.totpEncryptionKey,
        sessionTtlHours: deps.auth.sessionTtlHours,
        rateLimitStore: deps.auth.rateLimitStore,
        trustCfHeader: deps.auth.trustCfHeader,
        logger: deps.logger,
        now: deps.auth.now,
      }),
    );
    if (deps.auth.onboardingRepo) {
      app.route(
        "/api/onboarding",
        createOnboardingRoutes({
          authRepo: deps.auth.authRepo,
          onboardingRepo: deps.auth.onboardingRepo,
          cookieSecure: deps.auth.cookieSecure,
          logger: deps.logger,
          now: deps.auth.now,
        }),
      );
    }
    if (deps.auth.ledgerRepo) {
      app.route(
        "/api/accounts",
        createAccountsRoutes({
          authRepo: deps.auth.authRepo,
          ledgerRepo: deps.auth.ledgerRepo,
          cookieSecure: deps.auth.cookieSecure,
          now: deps.auth.now,
        }),
      );
      app.route(
        "/api/categories",
        createCategoriesRoutes({
          authRepo: deps.auth.authRepo,
          ledgerRepo: deps.auth.ledgerRepo,
          cookieSecure: deps.auth.cookieSecure,
          now: deps.auth.now,
        }),
      );
      app.route(
        "/api/transactions",
        createTransactionsRoutes({
          authRepo: deps.auth.authRepo,
          ledgerRepo: deps.auth.ledgerRepo,
          idempotencyStore: deps.auth.idempotencyStore,
          cookieSecure: deps.auth.cookieSecure,
          now: deps.auth.now,
        }),
      );
    }
    if (deps.auth.dashboardRepo) {
      app.route(
        "/api/recurring-bills",
        createRecurringBillsRoutes({
          authRepo: deps.auth.authRepo,
          dashboardRepo: deps.auth.dashboardRepo,
          idempotencyStore: deps.auth.idempotencyStore,
          cookieSecure: deps.auth.cookieSecure,
          now: deps.auth.now,
        }),
      );
      app.route(
        "/api/dashboard",
        createDashboardRoutes({
          authRepo: deps.auth.authRepo,
          dashboardRepo: deps.auth.dashboardRepo,
          cookieSecure: deps.auth.cookieSecure,
          now: deps.auth.now,
        }),
      );
    }
    if (deps.auth.slice5Repo) {
      app.route(
        "/api/budgets",
        createBudgetsRoutes({
          authRepo: deps.auth.authRepo,
          slice5Repo: deps.auth.slice5Repo,
          cookieSecure: deps.auth.cookieSecure,
          now: deps.auth.now,
        }),
      );
      app.route(
        "/api/export",
        createExportRoutes({
          authRepo: deps.auth.authRepo,
          slice5Repo: deps.auth.slice5Repo,
          cookieSecure: deps.auth.cookieSecure,
          logger: deps.logger,
          trustCfHeader: deps.auth.trustCfHeader,
          rateLimitMax: deps.auth.rateLimitMax?.export,
          now: deps.auth.now,
        }),
      );
    }
  }

  if (serveStaticWeb && deps.webDistDir) {
    registerStaticWebRoutes(app, deps.webDistDir, {
      canonicalOrigin: deps.auth?.frontendOrigin,
    });
  }

  app.notFound(createNotFoundHandler());
  app.onError(createErrorHandler(deps.logger));

  return app;
}
