export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const REDACTED_KEY_PATTERN =
  /password|passwd|secret|token|cookie|authorization|totp|recovery|database_url|service_role|email|note/i;
const CREDENTIAL_URL_PATTERN = /(postgres(?:ql)?:\/\/)[^@\s/]+@/gi;

function scrubString(value: string): string {
  return value.replace(CREDENTIAL_URL_PATTERN, "$1[REDACTED]@");
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) {
    return "[Truncated]";
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return scrubString(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: scrubString(value.message),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = REDACTED_KEY_PATTERN.test(key)
        ? "[REDACTED]"
        : sanitizeValue(entry, depth + 1);
    }
    return out;
  }
  return String(value);
}

export function redactMeta(
  meta?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!meta) {
    return undefined;
  }
  return sanitizeValue(meta) as Record<string, unknown>;
}

export function createLogger(service = "finance-tracker-api"): Logger {
  const write = (
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
  ): void => {
    const payload: Record<string, unknown> = {
      level,
      service,
      time: new Date().toISOString(),
      message,
    };
    const safeMeta = redactMeta(meta);
    if (safeMeta) {
      payload.meta = safeMeta;
    }
    const line = JSON.stringify(payload);
    if (level === "error" || level === "warn") {
      process.stderr.write(`${line}\n`);
    } else {
      process.stdout.write(`${line}\n`);
    }
  };

  return {
    debug: (message, meta) => write("debug", message, meta),
    info: (message, meta) => write("info", message, meta),
    warn: (message, meta) => write("warn", message, meta),
    error: (message, meta) => write("error", message, meta),
  };
}
