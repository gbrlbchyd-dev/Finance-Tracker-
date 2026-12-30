import { HealthResponseSchema } from "@finance-tracker/shared";
import { Hono } from "hono";
import type { DatabaseHealthResult } from "../db/pool.js";
import type { Logger } from "../lib/logger.js";
import type { AppVariables } from "../middleware/request-logger.js";

export function createHealthRoute(options: {
  checkDatabase: () => Promise<DatabaseHealthResult>;
  logger: Logger;
}): Hono<{ Variables: AppVariables }> {
  const router = new Hono<{ Variables: AppVariables }>();

  // Instance-local liveness check for platform routing/health probes.
  router.get("/live", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      {
        status: "ok",
        service: "finance-tracker-api",
        timestamp: new Date().toISOString(),
      },
      200,
    );
  });

  // Deep readiness check including PostgreSQL connectivity.
  router.get("/", async (c) => {
    const database = await options.checkDatabase();
    const isHealthy = database.status === "connected";

    if (!isHealthy) {
      options.logger.warn("Health check reported unreachable database", {
        requestId: c.get("requestId"),
      });
    }

    const payload = HealthResponseSchema.parse({
      status: isHealthy ? "ok" : "degraded",
      service: "finance-tracker-api",
      timestamp: new Date().toISOString(),
      database,
    });

    return c.json(payload, isHealthy ? 200 : 503);
  });

  return router;
}
