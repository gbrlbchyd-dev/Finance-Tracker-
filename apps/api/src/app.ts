import { Hono } from "hono";
import type { DatabaseHealthResult } from "./db/pool.js";
import type { Logger } from "./lib/logger.js";
import {
  createErrorHandler,
  createNotFoundHandler,
} from "./middleware/error-handler.js";
import {
  createRequestLoggerMiddleware,
  type AppVariables,
} from "./middleware/request-logger.js";
import { securityHeadersMiddleware } from "./middleware/security-headers.js";
import { createHealthRoute } from "./routes/health.js";

export interface AppDependencies {
  checkDatabase: () => Promise<DatabaseHealthResult>;
  logger: Logger;
}

export function createApp(deps: AppDependencies): Hono<{
  Variables: AppVariables;
}> {
  const app = new Hono<{ Variables: AppVariables }>();

  app.use("*", securityHeadersMiddleware);
  app.use("*", createRequestLoggerMiddleware(deps.logger));

  app.route(
    "/api/health",
    createHealthRoute({
      checkDatabase: deps.checkDatabase,
      logger: deps.logger,
    }),
  );

  app.notFound(createNotFoundHandler());
  app.onError(createErrorHandler(deps.logger));

  return app;
}
