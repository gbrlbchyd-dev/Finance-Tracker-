import {
  ApiErrorResponseSchema,
  HealthResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  OkResponseSchema,
  OnboardingCompleteResponseSchema,
  TotpSetupResponseSchema,
  TotpVerifyResponseSchema,
  type HealthResponse,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type OkResponse,
  type OnboardingCompleteRequest,
  type OnboardingCompleteResponse,
  type RegisterRequest,
  type TotpDisableRequest,
  type TotpSetupResponse,
  type TotpVerifyRequest,
  type TotpVerifyResponse,
} from "@finance-tracker/shared";

interface SchemaParser<T> {
  parse(data: unknown): T;
}

const SLOW_SERVER_THRESHOLD_MS = 1_500;
const DEFAULT_TIMEOUT_MS = 35_000;

function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim() ?? "";
  return configured.replace(/\/+$/, "");
}

export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${resolveApiBaseUrl()}${normalizedPath}`;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  onSlowServer?: () => void;
  timeoutMs?: number;
}

async function requestJson<T>(
  path: string,
  schema: SchemaParser<T>,
  options: RequestOptions = {},
): Promise<T> {
  const slowTimer = options.onSlowServer
    ? window.setTimeout(options.onSlowServer, SLOW_SERVER_THRESHOLD_MS)
    : undefined;

  const timeoutController = new AbortController();
  const timeoutTimer = window.setTimeout(
    () => timeoutController.abort(),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  const onExternalAbort = (): void => timeoutController.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  try {
    const response = await fetch(buildApiUrl(path), {
      method: options.method ?? "GET",
      credentials: "include",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: timeoutController.signal,
    });

    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsedError = ApiErrorResponseSchema.safeParse(json);
      if (parsedError.success) {
        throw new ApiClientError(
          response.status,
          parsedError.data.error.code,
          parsedError.data.error.message,
        );
      }
      throw new ApiClientError(
        response.status,
        "REQUEST_FAILED",
        "Something went wrong. Please try again.",
      );
    }

    return schema.parse(json);
  } finally {
    if (slowTimer !== undefined) {
      window.clearTimeout(slowTimer);
    }
    window.clearTimeout(timeoutTimer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}

export interface SlowOption {
  signal?: AbortSignal;
  onSlowServer?: () => void;
}

export function fetchHealth(options: SlowOption = {}): Promise<HealthResponse> {
  return requestJson("/api/health", HealthResponseSchema, {
    method: "GET",
    ...options,
  });
}

export function fetchMe(options: SlowOption = {}): Promise<MeResponse> {
  return requestJson("/api/me", MeResponseSchema, {
    method: "GET",
    ...options,
  });
}

export function registerAccount(
  input: RegisterRequest,
  options: SlowOption = {},
): Promise<MeResponse> {
  return requestJson("/api/auth/register", MeResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function loginAccount(
  input: LoginRequest,
  options: SlowOption = {},
): Promise<LoginResponse> {
  return requestJson("/api/auth/login", LoginResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function logoutAccount(options: SlowOption = {}): Promise<OkResponse> {
  return requestJson("/api/auth/logout", OkResponseSchema, {
    method: "POST",
    ...options,
  });
}

export function startTwoFactorSetup(
  options: SlowOption = {},
): Promise<TotpSetupResponse> {
  return requestJson("/api/auth/2fa/setup", TotpSetupResponseSchema, {
    method: "POST",
    ...options,
  });
}

export function verifyTwoFactorSetup(
  input: TotpVerifyRequest,
  options: SlowOption = {},
): Promise<TotpVerifyResponse> {
  return requestJson("/api/auth/2fa/verify", TotpVerifyResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function disableTwoFactor(
  input: TotpDisableRequest,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson("/api/auth/2fa/disable", OkResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function completeOnboarding(
  input: OnboardingCompleteRequest,
  options: SlowOption = {},
): Promise<OnboardingCompleteResponse> {
  return requestJson(
    "/api/onboarding/complete",
    OnboardingCompleteResponseSchema,
    {
      method: "POST",
      body: input,
      ...options,
    },
  );
}
