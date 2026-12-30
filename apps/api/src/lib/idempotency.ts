import { createHash } from "node:crypto";
import type { DatabasePool } from "../db/pool.js";
import { AppError } from "./errors.js";

export interface IdempotencyRecord {
  requestHash: string;
  statusCode: number;
  responseJson: unknown;
}

export interface IdempotencyStore {
  get(input: {
    userId: string;
    key: string;
    method: string;
    path: string;
  }): Promise<IdempotencyRecord | null>;
  save(input: {
    userId: string;
    key: string;
    method: string;
    path: string;
    requestHash: string;
    statusCode: number;
    responseJson: unknown;
  }): Promise<IdempotencyRecord>;
  pruneExpired?(before: Date): Promise<void>;
}

const IDEMPOTENCY_KEY_MAX_LEN = 128;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const entry = (value as Record<string, unknown>)[key];
    if (entry !== undefined) {
      sorted[key] = canonicalize(entry);
    }
  }
  return sorted;
}

export function hashIdempotencyRequest(payload: unknown): string {
  const serialized = JSON.stringify(canonicalize(payload)) ?? "null";
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

export function parseIdempotencyKey(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > IDEMPOTENCY_KEY_MAX_LEN || /[\r\n\0]/.test(trimmed)) {
    throw new AppError({
      statusCode: 400,
      code: "INVALID_IDEMPOTENCY_KEY",
      message: "Invalid Idempotency-Key header.",
    });
  }
  return trimmed;
}

export function createPgIdempotencyStore(pool: DatabasePool): IdempotencyStore {
  return {
    async get(input): Promise<IdempotencyRecord | null> {
      const res = await pool.query<{
        request_hash: string;
        status_code: number;
        response_json: unknown;
      }>(
        `
        SELECT request_hash, status_code, response_json
        FROM idempotency_keys
        WHERE user_id = $1 AND key = $2 AND method = $3 AND path = $4
        LIMIT 1
        `,
        [input.userId, input.key, input.method, input.path],
      );
      const row = res.rows[0];
      if (!row) {
        return null;
      }
      return {
        requestHash: row.request_hash.trim(),
        statusCode: Number(row.status_code),
        responseJson: row.response_json,
      };
    },

    async save(input): Promise<IdempotencyRecord> {
      const inserted = await pool.query<{
        request_hash: string;
        status_code: number;
        response_json: unknown;
      }>(
        `
        INSERT INTO idempotency_keys (
          user_id,
          key,
          method,
          path,
          request_hash,
          status_code,
          response_json
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        ON CONFLICT (user_id, key, method, path) DO NOTHING
        RETURNING request_hash, status_code, response_json
        `,
        [
          input.userId,
          input.key,
          input.method,
          input.path,
          input.requestHash,
          input.statusCode,
          JSON.stringify(input.responseJson),
        ],
      );
      const row = inserted.rows[0];
      if (row) {
        return {
          requestHash: row.request_hash.trim(),
          statusCode: Number(row.status_code),
          responseJson: row.response_json,
        };
      }
      const existing = await this.get(input);
      if (!existing) {
        throw new Error("Failed to persist or retrieve idempotency record");
      }
      return existing;
    },

    async pruneExpired(before): Promise<void> {
      await pool.query("DELETE FROM idempotency_keys WHERE created_at < $1", [
        before.toISOString(),
      ]);
    },
  };
}

export async function executeIdempotent<T>(options: {
  store?: IdempotencyStore;
  userId: string;
  key: string | null;
  method: string;
  path: string;
  requestPayload: unknown;
  statusCode: number;
  nowMs?: number;
  execute: () => Promise<T>;
}): Promise<{ statusCode: number; body: unknown; replayed: boolean }> {
  if (!options.store || !options.key) {
    const body = await options.execute();
    return { statusCode: options.statusCode, body, replayed: false };
  }

  const requestHash = hashIdempotencyRequest(options.requestPayload);
  const existing = await options.store.get({
    userId: options.userId,
    key: options.key,
    method: options.method,
    path: options.path,
  });

  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new AppError({
        statusCode: 409,
        code: "IDEMPOTENCY_KEY_REUSED",
        message: "This request key was already used with different details.",
      });
    }
    return {
      statusCode: existing.statusCode,
      body: existing.responseJson,
      replayed: true,
    };
  }

  const body = await options.execute();
  const saved = await options.store.save({
    userId: options.userId,
    key: options.key,
    method: options.method,
    path: options.path,
    requestHash,
    statusCode: options.statusCode,
    responseJson: body,
  });

  if (saved.requestHash !== requestHash) {
    throw new AppError({
      statusCode: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
      message: "This request key was already used with different details.",
    });
  }

  if (options.store.pruneExpired && options.nowMs !== undefined) {
    void options.store
      .pruneExpired(new Date(options.nowMs - IDEMPOTENCY_TTL_MS))
      .catch(() => undefined);
  }

  return {
    statusCode: saved.statusCode,
    body: saved.responseJson,
    replayed: false,
  };
}
