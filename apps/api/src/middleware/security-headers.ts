import type { MiddlewareHandler } from "hono";

const API_CSP = "default-src 'none'; frame-ancestors 'none'";
const WEB_CSP_BASE =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

export const securityHeadersMiddleware: MiddlewareHandler = async (c, next) => {
  await next();
  const isHttps = c.req.header("x-forwarded-proto") === "https";
  const path = c.req.path;
  const isApiPath = path === "/api" || path.startsWith("/api/");

  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("X-Frame-Options", "DENY");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  c.header("Cross-Origin-Resource-Policy", "same-site");
  c.header(
    "Content-Security-Policy",
    isApiPath
      ? API_CSP
      : isHttps
        ? `${WEB_CSP_BASE}; upgrade-insecure-requests`
        : WEB_CSP_BASE,
  );
  if (isHttps) {
    c.header(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
  }
};
