import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "../config/env.js";
import { createLogger } from "../lib/logger.js";
import { createDatabasePool } from "./pool.js";

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(CURRENT_DIR, "../../../../supabase/migrations");

async function runMigrations(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger("finance-tracker-migrate");
  const pool = createDatabasePool(env);

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
          REVOKE ALL ON TABLE public.schema_migrations FROM anon;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
          REVOKE ALL ON TABLE public.schema_migrations FROM authenticated;
        END IF;
      END;
      $$;
    `);

    const entries = await readdir(MIGRATIONS_DIR);
    const sqlFiles = entries
      .filter((name) => name.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    for (const filename of sqlFiles) {
      const existing = await pool.query<{ version: string }>(
        "SELECT version FROM schema_migrations WHERE version = $1",
        [filename],
      );
      if (existing.rowCount && existing.rowCount > 0) {
        logger.info("Skipping already applied migration", { version: filename });
        continue;
      }

      const sql = await readFile(path.join(MIGRATIONS_DIR, filename), "utf8");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query(
          "INSERT INTO schema_migrations (version) VALUES ($1)",
          [filename],
        );
        await client.query("COMMIT");
        logger.info("Applied migration", { version: filename });
      } catch (error) {
        await client.query("ROLLBACK");
        logger.error("Migration failed and was rolled back", {
          version: filename,
          error,
        });
        throw error;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

runMigrations().catch((error) => {
  const logger = createLogger("finance-tracker-migrate");
  logger.error("Migration runner exited with error", { error });
  process.exitCode = 1;
});
