import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ApiErrorResponseSchema, HealthResponseSchema } from "@finance-tracker/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type { AuthRepository } from "../lib/auth-types.js";
import { deriveEncryptionKey } from "../lib/crypto.js";
import type { Logger } from "../lib/logger.js";

function createTestLogger(): Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

function createStubAuthRepo(): AuthRepository {
  return {
    createUser: vi.fn(),
    findOrCreateGoogleUser: vi.fn(),
    findUserByEmail: vi.fn(async () => null),
    findUserById: vi.fn(async () => null),
    createSession: vi.fn(),
    findSessionWithUser: vi.fn(async () => null),
    deleteSession: vi.fn(),
    setPendingTotpSecret: vi.fn(),
    enableTotpWithRecoveryCodes: vi.fn(),
    listUnusedRecoveryCodes: vi.fn(async () => []),
    markRecoveryCodeUsed: vi.fn(async () => false),
    consumeTotpStep: vi.fn(async () => true),
    disableTotp: vi.fn(),
    updateUserProfile: vi.fn(async () => null),
  };
}

describe("single-origin static web serving", () => {
  let tempDir = "";
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "ft-static-web-"));
    await mkdir(path.join(tempDir, "assets"), { recursive: true });
    await writeFile(
      path.join(tempDir, "index.html"),
      '<!doctype html><html><head><meta property="og:image" content="/og-image.png" /><meta name="twitter:image" content="/og-image.png" /></head><body><div id="root">Paymargin</div></body></html>',
      "utf8",
    );
    await writeFile(
      path.join(tempDir, "og-image.png"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    await writeFile(
      path.join(tempDir, "favicon.svg"),
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'></svg>",
      "utf8",
    );
    await writeFile(
      path.join(tempDir, "site.webmanifest"),
      JSON.stringify({ name: "Paymargin", short_name: "Paymargin" }),
      "utf8",
    );
    await writeFile(
      path.join(tempDir, "theme-init.js"),
      "console.log('theme');",
      "utf8",
    );
    await writeFile(
      path.join(tempDir, "assets", "app-abc123.js"),
      "export const ok = true;",
      "utf8",
    );
    await writeFile(path.join(tempDir, ".secret"), "nope", "utf8");

    app = createApp({
      checkDatabase: async () => ({ status: "connected", latencyMs: 5 }),
      logger: createTestLogger(),
      webDistDir: tempDir,
      auth: {
        authRepo: createStubAuthRepo(),
        frontendOrigin: "https://web.example.com",
        additionalAllowedOrigins: ["https://api.example.com"],
        cookieSecure: true,
        sessionTtlHours: 24,
        totpEncryptionKey: deriveEncryptionKey(
          "static-web-test-key-at-least-32-chars-long",
        ),
      },
    });
  });

  afterAll(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("serves index.html on GET / with web CSP and OWASP headers", async () => {
    const res = await app.request("/", {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(res.headers.get("strict-transport-security")).toContain("max-age=");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-site");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("upgrade-insecure-requests");
    const html = await res.text();
    expect(html).toContain("Paymargin");
    expect(html).toContain(
      '<meta property="og:image" content="https://web.example.com/og-image.png" />',
    );
    expect(html).toContain(
      '<meta name="twitter:image" content="https://web.example.com/og-image.png" />',
    );
    expect(html).toContain(
      '<meta property="og:url" content="https://web.example.com/" />',
    );
    expect(html).toContain('<link rel="canonical" href="https://web.example.com/" />');
  });

  it("serves og-image.png, favicon.svg, and site.webmanifest with correct headers", async () => {
    const ogRes = await app.request("/og-image.png");
    expect(ogRes.status).toBe(200);
    expect(ogRes.headers.get("content-type")).toBe("image/png");
    expect(ogRes.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(ogRes.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(ogRes.headers.get("x-content-type-options")).toBe("nosniff");

    const iconRes = await app.request("/favicon.svg");
    expect(iconRes.status).toBe(200);
    expect(iconRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(iconRes.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(iconRes.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(iconRes.headers.get("x-content-type-options")).toBe("nosniff");

    const manifestRes = await app.request("/site.webmanifest");
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get("content-type")).toContain(
      "application/manifest+json",
    );
    expect(manifestRes.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("serves hashed Vite assets with immutable caching", async () => {
    const res = await app.request("/assets/app-abc123.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(await res.text()).toContain("export const ok = true");
  });

  it("serves SPA fallback for client routes and 404 for missing assets", async () => {
    const spaRes = await app.request("/overview/bills");
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get("content-type")).toContain("text/html");
    expect(spaRes.headers.get("cache-control")).toBe("no-cache");

    const missingAsset = await app.request("/assets/does-not-exist.js");
    expect(missingAsset.status).toBe(404);
    expect(missingAsset.headers.get("content-type") ?? "").not.toContain(
      "text/html",
    );
  });

  it("supports HEAD / with empty body and matching headers", async () => {
    const res = await app.request("/", { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toBe("");
  });

  it("blocks dotfiles and path traversal attempts", async () => {
    const dotRes = await app.request("/.secret");
    expect(dotRes.status).toBe(404);

    const traversalRaw = await app.request("/../../package.json");
    expect(traversalRaw.status).toBe(404);

    const traversalEncoded = await app.request("/%2e%2e/package.json");
    expect(traversalEncoded.status).toBe(404);
  });

  it("keeps strict default-src 'none' CSP and JSON responses on /api/*", async () => {
    const healthRes = await app.request("/api/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("content-security-policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    const body = HealthResponseSchema.parse(await healthRes.json());
    expect(body.database.status).toBe("connected");

    const missingApi = await app.request("/api/not-found");
    expect(missingApi.status).toBe(404);
    const err = ApiErrorResponseSchema.parse(await missingApi.json());
    expect(err.error.code).toBe("NOT_FOUND");
  });

  it("allows additionalAllowedOrigins on state-changing API calls and blocks unknown origins", async () => {
    const allowedRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: {
        Origin: "https://api.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: "nobody@example.test",
        password: "not-a-real-password-000",
      }),
    });
    expect(allowedRes.status).toBe(401);
    const allowedErr = ApiErrorResponseSchema.parse(await allowedRes.json());
    expect(allowedErr.error.code).toBe("INVALID_CREDENTIALS");

    const blockedRes = await app.request("/api/auth/login", {
      method: "POST",
      headers: {
        Origin: "https://evil.example.net",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: "nobody@example.test",
        password: "not-a-real-password-000",
      }),
    });
    expect(blockedRes.status).toBe(403);
    const blockedErr = ApiErrorResponseSchema.parse(await blockedRes.json());
    expect(blockedErr.error.code).toBe("ORIGIN_MISMATCH");
  });
});
