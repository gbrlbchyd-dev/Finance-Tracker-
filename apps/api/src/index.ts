import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createPgAuthRepository } from "./db/auth-repository.js";
import { createPgDashboardRepository } from "./db/dashboard-repository.js";
import { createPgLedgerRepository } from "./db/ledger-repository.js";
import { createPgOnboardingRepository } from "./db/onboarding-repository.js";
import { checkDatabaseHealth, createDatabasePool } from "./db/pool.js";
import { createPgSlice5Repository } from "./db/slice5-repository.js";
import { deriveEncryptionKey } from "./lib/crypto.js";
import { createPgIdempotencyStore } from "./lib/idempotency.js";
import { createLogger } from "./lib/logger.js";
import { createResendMailer } from "./lib/mailer.js";
import { hasBuiltWebApp } from "./lib/static-web.js";
import { createPgRateLimitStore } from "./middleware/rate-limit.js";

const logger = createLogger();
const env = loadEnv();
const pool = createDatabasePool(env, logger);
const idempotencyStore = createPgIdempotencyStore(pool);
const rateLimitStore = createPgRateLimitStore(pool);
const authRepo = createPgAuthRepository(pool);
const onboardingRepo = createPgOnboardingRepository(pool);
const ledgerRepo = createPgLedgerRepository(pool);
const dashboardRepo = createPgDashboardRepository(pool);
const slice5Repo = createPgSlice5Repository(pool);

const webDistDir = path.resolve(
  fileURLToPath(new URL("../../web/dist", import.meta.url)),
);
const staticWebEnabled = hasBuiltWebApp(webDistDir);

let renderExternalOrigin: string | undefined;
const renderExternalUrl = process.env.RENDER_EXTERNAL_URL?.trim();
if (renderExternalUrl) {
  try {
    renderExternalOrigin = new URL(renderExternalUrl).origin;
  } catch {
    logger.warn("Ignoring invalid RENDER_EXTERNAL_URL value");
  }
}

const canonicalAppOrigin =
  staticWebEnabled &&
  renderExternalOrigin &&
  env.FRONTEND_ORIGIN.endsWith(".onrender.com")
    ? renderExternalOrigin
    : env.FRONTEND_ORIGIN;

const additionalAllowedOrigins = [
  ...new Set(
    [env.FRONTEND_ORIGIN, renderExternalOrigin].filter(
      (origin): origin is string =>
        Boolean(origin) && origin !== canonicalAppOrigin,
    ),
  ),
];

const googleOAuth =
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        redirectUri:
          env.GOOGLE_REDIRECT_URI ??
          `${canonicalAppOrigin}/api/auth/google/callback`,
      }
    : undefined;

const mailer =
  env.RESEND_API_KEY && env.EMAIL_FROM
    ? createResendMailer({
        apiKey: env.RESEND_API_KEY,
        from: env.EMAIL_FROM,
      })
    : undefined;

const app = createApp({
  checkDatabase: () => checkDatabaseHealth(pool),
  logger,
  webDistDir,
  auth: {
    authRepo,
    onboardingRepo,
    ledgerRepo,
    dashboardRepo,
    slice5Repo,
    idempotencyStore,
    rateLimitStore,
    mailer,
    trustCfHeader: env.TRUST_PROXY_CF,
    frontendOrigin: canonicalAppOrigin,
    additionalAllowedOrigins,
    cookieSecure: env.COOKIE_SECURE,
    sessionTtlHours: env.SESSION_TTL_HOURS,
    totpEncryptionKey: deriveEncryptionKey(env.TOTP_ENCRYPTION_KEY),
    googleOAuth,
  },
});

const server = serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    logger.info("API server listening", {
      port: info.port,
      nodeEnv: env.NODE_ENV,
      nodeVersion: process.version,
      staticWebEnabled,
    });
  },
);

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info("Graceful shutdown initiated", { signal });

  server.close(() => {
    pool
      .end()
      .then(() => {
        logger.info("Database pool closed cleanly");
        process.exit(0);
      })
      .catch((error: unknown) => {
        logger.error("Error closing database pool", { error });
        process.exit(1);
      });
  });

  setTimeout(() => {
    logger.warn("Forcing shutdown after timeout");
    process.exit(1);
  }, 10_000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
