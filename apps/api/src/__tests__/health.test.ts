import {
  ApiErrorResponseSchema,
  HealthResponseSchema,
} from "@finance-tracker/shared";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type { Logger } from "../lib/logger.js";

function createTestLogger(): Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

describe("GET /api/health", () => {
  it("returns 200 with connected database status and security headers", async () => {
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 12 }),
      logger: createTestLogger(),
    });

    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-request-id")).toBeTruthy();

    const body = HealthResponseSchema.parse(await res.json());
    expect(body.status).toBe("ok");
    expect(body.database).toEqual({ status: "connected", latencyMs: 12 });
  });

  it("returns 503 degraded when database is unreachable", async () => {
    const logger = createTestLogger();
    const app = createApp({
      checkDatabase: async () => ({ status: "unreachable" }),
      logger,
    });

    const res = await app.request("/api/health");
    expect(res.status).toBe(503);

    const body = HealthResponseSchema.parse(await res.json());
    expect(body.status).toBe("degraded");
    expect(body.database).toEqual({ status: "unreachable" });
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("returns 404 envelope for unknown endpoints", async () => {
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 1 }),
      logger: createTestLogger(),
    });

    const res = await app.request("/api/does-not-exist");
    expect(res.status).toBe(404);

    const body = ApiErrorResponseSchema.parse(await res.json());
    expect(body.error.code).toBe("NOT_FOUND");
    expect(body.error.requestId).toBeTruthy();
  });

  it("redacts unexpected thrown errors behind a safe 500 envelope", async () => {
    const logger = createTestLogger();
    const app = createApp({
      checkDatabase: async () => {
        throw new Error("postgresql://secret:password@db.internal:5432/prod");
      },
      logger,
    });

    const res = await app.request("/api/health");
    expect(res.status).toBe(500);

    const body = ApiErrorResponseSchema.parse(await res.json());
    expect(body.error.code).toBe("INTERNAL_ERROR");
    expect(body.error.message).not.toContain("postgresql://");
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("returns 200 service pointer on GET /", async () => {
    const app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 1 }),
      logger: createTestLogger(),
    });

    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.json()).toEqual({
      service: "finance-tracker-api",
      status: "ok",
      health: "/api/health",
    });
  });

  it("returns 200 on GET /api/health/live without querying the database", async () => {
    const checkDatabase = vi.fn(async () => {
      throw new Error("database should not be queried by liveness probe");
    });
    const app = createApp({
      checkDatabase,
      logger: createTestLogger(),
    });

    const res = await app.request("/api/health/live");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(checkDatabase).not.toHaveBeenCalled();
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      status: "ok",
      service: "finance-tracker-api",
    });
    expect(typeof body.timestamp).toBe("string");
  });
});
