import { existsSync } from "node:fs";
import { realpath, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Hono } from "hono";
import type { AppVariables } from "../middleware/request-logger.js";

const CONTENT_TYPES = new Map<string, string>([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".txt", "text/plain; charset=utf-8"],
]);

const PUBLIC_BRAND_ASSETS = new Set([
  "/og-image.png",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/favicon.svg",
]);

export interface StaticWebOptions {
  canonicalOrigin?: string;
}

function getContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return CONTENT_TYPES.get(ext) ?? "application/octet-stream";
}

function getCacheControl(normalizedPath: string, isSpaFallback: boolean): string {
  if (isSpaFallback || normalizedPath === "/index.html") {
    return "no-cache";
  }
  if (normalizedPath.startsWith("/assets/")) {
    return "public, max-age=31536000, immutable";
  }
  if (PUBLIC_BRAND_ASSETS.has(normalizedPath)) {
    return "public, max-age=86400";
  }
  return "public, max-age=3600";
}

function normalizeCanonicalOrigin(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function rewriteIndexHtmlForOrigin(html: string, canonicalOrigin: string): string {
  const escaped = escapeHtmlAttr(canonicalOrigin);
  let updated = html.replaceAll(
    'content="/og-image.png"',
    `content="${escaped}/og-image.png"`,
  );
  if (!updated.includes('property="og:url"') && updated.includes("</head>")) {
    const injected =
      `    <meta property="og:url" content="${escaped}/" />\n` +
      `    <link rel="canonical" href="${escaped}/" />\n`;
    updated = updated.replace("</head>", `${injected}  </head>`);
  }
  return updated;
}

function isWithinRoot(candidate: string, rootDir: string): boolean {
  return candidate === rootDir || candidate.startsWith(rootDir + path.sep);
}

function hasDotSegment(normalizedPath: string): boolean {
  return normalizedPath
    .split("/")
    .some((segment) => segment.length > 0 && segment.startsWith("."));
}

function looksLikeAssetPath(normalizedPath: string): boolean {
  if (normalizedPath.startsWith("/assets/")) {
    return true;
  }
  const baseName = path.posix.basename(normalizedPath);
  return baseName.includes(".");
}

function toArrayBufferBytes(buffer: Buffer): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(buffer.byteLength));
  bytes.set(buffer);
  return bytes;
}

export function hasBuiltWebApp(webDistDir: string | undefined): webDistDir is string {
  if (!webDistDir) {
    return false;
  }
  return existsSync(path.join(path.resolve(webDistDir), "index.html"));
}

/**
 * Registers single-origin static file serving and SPA fallback for the built
 * React frontend (`apps/web/dist`). Leaves `/api` and `/api/*` untouched so
 * unknown API paths still return the structured JSON 404 envelope.
 */
export function registerStaticWebRoutes(
  app: Hono<{ Variables: AppVariables }>,
  webDistDir: string,
  options: StaticWebOptions = {},
): void {
  const rootDir = path.resolve(webDistDir);
  const indexFile = path.join(rootDir, "index.html");
  const canonicalOrigin = normalizeCanonicalOrigin(options.canonicalOrigin);
  let realRootPromise: Promise<string> | null = null;
  let cachedIndexHtml: string | null = null;

  const getRealRoot = (): Promise<string> => {
    if (!realRootPromise) {
      realRootPromise = realpath(rootDir);
    }
    return realRootPromise;
  };

  app.on(["GET", "HEAD"], "*", async (c, next) => {
    const rawPath = c.req.path;
    if (rawPath === "/api" || rawPath.startsWith("/api/")) {
      return next();
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      return c.text("Bad Request", 400);
    }

    if (decodedPath.includes("\0")) {
      return c.text("Bad Request", 400);
    }

    const normalizedPosix = path.posix.normalize(
      decodedPath.startsWith("/") ? decodedPath : `/${decodedPath}`,
    );

    if (hasDotSegment(normalizedPosix)) {
      return c.text("Not Found", 404);
    }

    const realRoot = await getRealRoot();

    const serveFile = async (
      filePath: string,
      cacheControl: string,
    ): Promise<Response> => {
      const contentType = getContentType(filePath);
      const isHead = c.req.method === "HEAD";
      c.header("Content-Type", contentType);
      c.header("Cache-Control", cacheControl);
      if (isHead) {
        return c.body(null, 200);
      }
      const data = await readFile(filePath);
      return c.body(toArrayBufferBytes(data), 200);
    };

    const serveIndex = async (resolvedIndex: string): Promise<Response> => {
      c.header("Content-Type", "text/html; charset=utf-8");
      c.header("Cache-Control", getCacheControl("/index.html", true));
      if (c.req.method === "HEAD") {
        return c.body(null, 200);
      }
      if (cachedIndexHtml === null) {
        const raw = await readFile(resolvedIndex, "utf8");
        cachedIndexHtml = canonicalOrigin
          ? rewriteIndexHtmlForOrigin(raw, canonicalOrigin)
          : raw;
      }
      return c.body(cachedIndexHtml, 200);
    };

    if (normalizedPosix !== "/") {
      const candidate = path.resolve(rootDir, `.${normalizedPosix}`);
      if (!isWithinRoot(candidate, rootDir)) {
        return c.text("Not Found", 404);
      }

      try {
        const fileStat = await stat(candidate);
        if (fileStat.isFile()) {
          const resolvedReal = await realpath(candidate);
          if (!isWithinRoot(resolvedReal, realRoot)) {
            return c.text("Not Found", 404);
          }
          if (normalizedPosix === "/index.html") {
            return await serveIndex(resolvedReal);
          }
          return await serveFile(
            resolvedReal,
            getCacheControl(normalizedPosix, false),
          );
        }
      } catch {
        // File does not exist; fall through to asset 404 or SPA fallback.
      }

      if (looksLikeAssetPath(normalizedPosix)) {
        return c.text("Not Found", 404);
      }
    }

    try {
      const resolvedIndex = await realpath(indexFile);
      if (!isWithinRoot(resolvedIndex, realRoot)) {
        return c.text("Not Found", 404);
      }
      return await serveIndex(resolvedIndex);
    } catch {
      return next();
    }
  });
}
