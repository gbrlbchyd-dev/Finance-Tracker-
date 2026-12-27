import { Hono } from "hono";
import type { DatabaseHealthResult } from "./db/pool.js";
import type { AuthRepository } from "./lib/auth-types.js";
import type { LedgerRepository } from "./lib/ledger-types.js";
import type { Logger } from "./lib/logger.js";
import type { OnboardingRepository } from "./lib/onboarding-types.js";
import {
  createCorsMiddleware,
  createOriginGuardMiddleware,
} from "./middleware/cors-csrf.js";
import {
  createErrorHandler,
  createNotFoundHandler,
} from "./middleware/error-handler.js";
import {
  createRequestLoggerMiddleware,
  type AppVariables,
} from "./middleware/request-logger.js";
import { securityHeadersMiddleware } from "./middleware/security-headers.js";
import { createAccountsRoutes } from "./routes/accounts.js";
import { createAuthRoutes } from "./routes/auth.js";
import { createCategoriesRoutes } from "./routes/categories.js";
import { createHealthRoute } from "./routes/health.js";
import { createMeRoute } from "./routes/me.js";
import { createOnboardingRoutes } from "./routes/onboarding.js";
import { createTransactionsRoutes } from "./routes/transactions.js";

export interface AuthAppConfig {
  authRepo: AuthRepository;
  onboardingRepo?: OnboardingRepository;
  ledgerRepo?: LedgerRepository;
  frontendOrigin: string;
  cookieSecure: boolean;
  sessionTtlHours: number;
  totpEncryptionKey: Buffer;
  now?: () => number;
  rateLimitMax?: {
    register?: number;
    login?: number;
    twoFactor?: number;
  };
}

export interface AppDependencies {
  checkDatabase: () => Promise<DatabaseHealthResult>;
  logger: Logger;
  auth?: AuthAppConfig;
}

export function createApp(deps: AppDependencies): Hono<{
  Variables: AppVariables;
}> {
  const app = new Hono<{ Variables: AppVariables }>();

  app.use("*", securityHeadersMiddleware);
  app.use("*", createRequestLoggerMiddleware(deps.logger));

  if (deps.auth) {
    app.use("/api/*", createCorsMiddleware(deps.auth.frontendOrigin));
    app.use(
      "/api/*",
      createOriginGuardMiddleware({
        allowedOrigin: deps.auth.frontendOrigin,
        cookieSecure: deps.auth.cookieSecure,
      }),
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
        now: deps.auth.now,
        rateLimitMax: deps.auth.rateLimitMax,
      }),
    );
    app.route(
      "/api/me",
      createMeRoute({
        authRepo: deps.auth.authRepo,
        cookieSecure: deps.auth.cookieSecure,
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
          cookieSecure: deps.auth.cookieSecure,
          now: deps.auth.now,
        }),
      );
    }
  }

  app.notFound(createNotFoundHandler());
  app.onError(createErrorHandler(deps.logger));

  return app;
}
