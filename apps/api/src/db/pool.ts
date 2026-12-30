import pg from "pg";
import type { PoolConfig } from "pg";
import type { AppEnv } from "../config/env.js";
import type { Logger } from "../lib/logger.js";

const { Pool } = pg;

export type DatabasePool = pg.Pool;

export type DatabaseHealthResult =
  | { status: "connected"; latencyMs: number }
  | { status: "unreachable" };

function stripConflictingSslParams(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  parsed.searchParams.delete("sslmode");
  parsed.searchParams.delete("sslcert");
  parsed.searchParams.delete("sslkey");
  parsed.searchParams.delete("sslrootcert");
  return parsed.toString();
}

function buildSslConfig(
  env: Pick<
    AppEnv,
    "DATABASE_SSL" | "DATABASE_SSL_REJECT_UNAUTHORIZED" | "DATABASE_CA_CERT"
  >,
): PoolConfig["ssl"] {
  if (!env.DATABASE_SSL) {
    return false;
  }

  const ca = env.DATABASE_CA_CERT?.trim();
  if (ca) {
    return {
      ca: ca.replace(/\\n/g, "\n"),
      rejectUnauthorized: true,
    };
  }

  return {
    rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED,
  };
}

/**
 * Creates a pg Pool tuned for Supabase Shared Pooler (Session mode, IPv4 :5432, SSL).
 */
export function createDatabasePool(
  env: Pick<
    AppEnv,
    | "DATABASE_URL"
    | "DATABASE_SSL"
    | "DATABASE_SSL_REJECT_UNAUTHORIZED"
    | "DATABASE_CA_CERT"
  >,
  logger?: Pick<Logger, "error">,
): DatabasePool {
  const pool = new Pool({
    connectionString: stripConflictingSslParams(env.DATABASE_URL),
    ssl: buildSslConfig(env),
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
    statement_timeout: 15_000,
  });

  // Prevent dropped idle TCP sockets from crashing the Node.js process.
  pool.on("error", (error) => {
    logger?.error("Unexpected idle PostgreSQL client error", { error });
  });

  return pool;
}

export async function checkDatabaseHealth(
  pool: Pick<DatabasePool, "query">,
): Promise<DatabaseHealthResult> {
  const startedAt = performance.now();
  try {
    await pool.query("SELECT 1 AS ok");
    return {
      status: "connected",
      latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
    };
  } catch {
    return { status: "unreachable" };
  }
}
