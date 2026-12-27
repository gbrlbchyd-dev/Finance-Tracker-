import {
  HealthResponseSchema,
  type HealthResponse,
} from "@finance-tracker/shared";

const SLOW_SERVER_THRESHOLD_MS = 1_500;
const HEALTH_TIMEOUT_MS = 35_000;

function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim() ?? "";
  return configured.replace(/\/+$/, "");
}

export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${resolveApiBaseUrl()}${normalizedPath}`;
}

export interface FetchHealthOptions {
  signal?: AbortSignal;
  onSlowServer?: () => void;
}

export async function fetchHealth(
  options: FetchHealthOptions = {},
): Promise<HealthResponse> {
  const slowTimer = options.onSlowServer
    ? window.setTimeout(options.onSlowServer, SLOW_SERVER_THRESHOLD_MS)
    : undefined;

  const timeoutController = new AbortController();
  const timeoutTimer = window.setTimeout(
    () => timeoutController.abort(),
    HEALTH_TIMEOUT_MS,
  );

  const onExternalAbort = (): void => timeoutController.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetch(buildApiUrl("/api/health"), {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
      signal: timeoutController.signal,
    });

    const json: unknown = await response.json();
    return HealthResponseSchema.parse(json);
  } finally {
    if (slowTimer !== undefined) {
      window.clearTimeout(slowTimer);
    }
    window.clearTimeout(timeoutTimer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}
