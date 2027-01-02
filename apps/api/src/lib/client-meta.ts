import { createHash } from "node:crypto";
import type { Context } from "hono";

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_CHARS_RE = /^[0-9a-fA-F:]{2,45}$/;
const MAX_UA_LENGTH = 256;

function normalizeCandidateIp(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) {
    return null;
  }
  if (IPV4_RE.test(trimmed)) {
    const octets = trimmed.split(".").map(Number);
    if (octets.every((n) => n >= 0 && n <= 255)) {
      return trimmed;
    }
    return null;
  }
  if (trimmed.includes(":") && IPV6_CHARS_RE.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return null;
}

/**
 * Extracts client IP safely. Only trusts `CF-Connecting-IP` when
 * `trustCfHeader` is explicitly enabled (i.e. behind your own Cloudflare zone).
 */
export function extractClientIp(
  c: Context,
  options: { trustCfHeader?: boolean } = {},
): string {
  if (options.trustCfHeader) {
    const cfIp = normalizeCandidateIp(c.req.header("cf-connecting-ip"));
    if (cfIp) {
      return cfIp;
    }
  }

  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded) {
    // Use the rightmost entry appended by the immediate trusted proxy.
    const parts = forwarded.split(",");
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const candidate = normalizeCandidateIp(parts[i]);
      if (candidate) {
        return candidate;
      }
    }
  }

  return "unknown";
}

/**
 * Masks an IP address to a coarse prefix (/24 IPv4, /48 IPv6) for minimal
 * user-facing session/security context without storing exact client IPs.
 */
export function maskIpHint(ip: string | null | undefined): string | null {
  if (!ip || ip === "unknown") {
    return null;
  }
  const normalized = normalizeCandidateIp(ip);
  if (!normalized) {
    return null;
  }
  if (IPV4_RE.test(normalized)) {
    const parts = normalized.split(".");
    return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  }
  const groups = normalized.split(":").filter((g) => g.length > 0);
  if (groups.length === 0) {
    return null;
  }
  const prefix = groups.slice(0, 3).join(":");
  return `${prefix}::/48`;
}

/**
 * Strips ASCII control characters and clamps User-Agent strings before storage.
 */
export function sanitizeUserAgent(raw: string | undefined): string | null {
  if (!raw) {
    return null;
  }
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, " ").trim();
  if (!cleaned) {
    return null;
  }
  return cleaned.slice(0, MAX_UA_LENGTH);
}

/**
 * Converts a raw User-Agent into a concise human-readable browser/OS label.
 */
export function summarizeDeviceLabel(userAgent: string | null | undefined): string {
  if (!userAgent) {
    return "Web browser";
  }

  let browser = "Browser";
  if (/Edg\//i.test(userAgent)) {
    browser = "Edge";
  } else if (/OPR\/|Opera/i.test(userAgent)) {
    browser = "Opera";
  } else if (/CriOS\/|Chrome\//i.test(userAgent)) {
    browser = "Chrome";
  } else if (/FxiOS\/|Firefox\//i.test(userAgent)) {
    browser = "Firefox";
  } else if (/Safari\//i.test(userAgent) && !/Chrome\//i.test(userAgent)) {
    browser = "Safari";
  }

  let os = "";
  if (/iPhone/i.test(userAgent)) {
    os = "iPhone";
  } else if (/iPad/i.test(userAgent)) {
    os = "iPad";
  } else if (/Android/i.test(userAgent)) {
    os = "Android";
  } else if (/Macintosh|Mac OS X/i.test(userAgent)) {
    os = "macOS";
  } else if (/Windows/i.test(userAgent)) {
    os = "Windows";
  } else if (/Linux/i.test(userAgent)) {
    os = "Linux";
  }

  if (browser === "Browser" && !os) {
    return "Web browser";
  }
  return os ? `${browser} on ${os}` : browser;
}

/**
 * Hashes an identifier (e.g. email address) for durable rate-limit buckets so
 * personal email addresses are never stored in `rate_limit_buckets`.
 */
export function hashRateLimitIdentifier(value: string): string {
  return createHash("sha256")
    .update(value.trim().toLowerCase(), "utf8")
    .digest("hex")
    .slice(0, 32);
}

export function extractRequestMeta(
  c: Context,
  options: { trustCfHeader?: boolean } = {},
): { ipHint: string | null; userAgent: string | null } {
  const ip = extractClientIp(c, options);
  return {
    ipHint: maskIpHint(ip),
    userAgent: sanitizeUserAgent(c.req.header("user-agent")),
  };
}
