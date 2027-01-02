import {
  BRAND,
  AccountResponseSchema,
  AccountsListResponseSchema,
  ApiErrorResponseSchema,
  AuthProvidersResponseSchema,
  BudgetResponseSchema,
  BudgetsListResponseSchema,
  CategoriesListResponseSchema,
  CategoryResponseSchema,
  DashboardSummaryResponseSchema,
  HealthResponseSchema,
  ImportBackupResponseSchema,
  LoginResponseSchema,
  MeResponseSchema,
  OkResponseSchema,
  OnboardingCompleteResponseSchema,
  PayRecurringBillResponseSchema,
  RecurringBillResponseSchema,
  RecurringBillsListResponseSchema,
  RevokeSessionsResponseSchema,
  SecurityEventsListResponseSchema,
  SessionsListResponseSchema,
  TotpRegenerateRecoveryCodesResponseSchema,
  TotpSetupResponseSchema,
  TotpVerifyResponseSchema,
  TransactionResponseSchema,
  TransactionsListResponseSchema,
  TransferResponseSchema,
  type AccountResponse,
  type AccountsListResponse,
  type AuthProvidersResponse,
  type BudgetResponse,
  type BudgetsListResponse,
  type CategoriesListResponse,
  type CategoryResponse,
  type ChangePasswordRequest,
  type CreateAccountRequest,
  type CreateBudgetRequest,
  type CreateCategoryRequest,
  type CreateRecurringBillRequest,
  type CreateTransactionRequest,
  type CreateTransferRequest,
  type DashboardSummaryQuery,
  type DashboardSummaryResponse,
  type DeleteAccountRequest,
  type ExportDataset,
  type ForgotPasswordRequest,
  type GoogleMfaVerifyRequest,
  type HealthResponse,
  type ImportBackupRequest,
  type ImportBackupResponse,
  type LoginRequest,
  type LoginResponse,
  type MeResponse,
  type OkResponse,
  type OnboardingCompleteRequest,
  type OnboardingCompleteResponse,
  type PayRecurringBillRequest,
  type PayRecurringBillResponse,
  type RecurringBillResponse,
  type RecurringBillsListResponse,
  type RegisterRequest,
  type ResetPasswordRequest,
  type RevokeSessionsResponse,
  type SecurityEventsListResponse,
  type SessionsListResponse,
  type TotpDisableRequest,
  type TotpRegenerateRecoveryCodesRequest,
  type TotpRegenerateRecoveryCodesResponse,
  type TotpSetupRequest,
  type TotpSetupResponse,
  type TotpVerifyRequest,
  type TotpVerifyResponse,
  type TransactionListQuery,
  type TransactionResponse,
  type TransactionsListResponse,
  type TransferResponse,
  type UpdateAccountRequest,
  type UpdateBudgetRequest,
  type UpdateProfileRequest,
  type UpdateRecurringBillRequest,
  type UpdateTransactionRequest,
} from "@finance-tracker/shared";

interface SchemaParser<T> {
  parse(data: unknown): T;
}

const SLOW_SERVER_THRESHOLD_MS = 1_500;
const DEFAULT_TIMEOUT_MS = 20_000;
const COLD_START_TIMEOUT_MS = 75_000;
const WARMUP_RETRY_BASE_MS = 1_500;
const WARMUP_RETRY_MAX_MS = 3_500;

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `pm-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function resolveApiBaseUrl(): string {
  const configured = import.meta.env?.VITE_API_BASE_URL?.trim() ?? "";
  return configured.replace(/\/+$/, "");
}

export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${resolveApiBaseUrl()}${normalizedPath}`;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    requestId?: string,
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  onSlowServer?: () => void;
  timeoutMs?: number;
  idempotencyKey?: string;
}

function isJsonContentType(response: Response): boolean {
  const contentType = response.headers.get("content-type") ?? "";
  return contentType.toLowerCase().includes("json");
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      globalThis.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function requestJson<T>(
  path: string,
  schema: SchemaParser<T>,
  options: RequestOptions = {},
): Promise<T> {
  const slowTimer = options.onSlowServer
    ? globalThis.setTimeout(options.onSlowServer, SLOW_SERVER_THRESHOLD_MS)
    : undefined;

  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutTimer = globalThis.setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  const onExternalAbort = (): void => timeoutController.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.idempotencyKey) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }

  try {
    const response = await fetch(buildApiUrl(path), {
      method: options.method ?? "GET",
      credentials: "include",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: timeoutController.signal,
    });

    const isJson = isJsonContentType(response);
    const json: unknown = isJson ? await response.json().catch(() => null) : null;

    if (!response.ok) {
      const parsedError = ApiErrorResponseSchema.safeParse(json);
      if (parsedError.success) {
        throw new ApiClientError(
          response.status,
          parsedError.data.error.code,
          parsedError.data.error.message,
          parsedError.data.error.requestId,
        );
      }
      if (
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504
      ) {
        throw new ApiClientError(
          response.status,
          "SERVER_WAKING_UP",
          "The server is still waking up. Please wait a few seconds and try again.",
        );
      }
      throw new ApiClientError(
        response.status,
        "REQUEST_FAILED",
        `Request failed (${response.status}). Please try again.`,
      );
    }

    if (!isJson) {
      throw new ApiClientError(
        502,
        "API_PROXY_MISCONFIGURED",
        "Could not reach the ledger service. Please refresh the page or try again shortly.",
      );
    }

    try {
      return schema.parse(json);
    } catch {
      throw new ApiClientError(
        502,
        "INVALID_RESPONSE",
        "The server returned an unexpected response format. Please try again.",
      );
    }
  } catch (error) {
    if (error instanceof ApiClientError) {
      throw error;
    }
    if (timedOut) {
      throw new ApiClientError(
        408,
        "REQUEST_TIMEOUT",
        "The server took too long to respond. Please check your connection and try again.",
      );
    }
    if (options.signal?.aborted) {
      throw error;
    }
    if (error instanceof TypeError) {
      throw new ApiClientError(
        0,
        "NETWORK_ERROR",
        "Could not connect right now. Check your internet connection and try again.",
      );
    }
    throw new ApiClientError(
      0,
      "REQUEST_ERROR",
      "Could not reach the server. Please try again.",
    );
  } finally {
    if (slowTimer !== undefined) {
      globalThis.clearTimeout(slowTimer);
    }
    globalThis.clearTimeout(timeoutTimer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}

export interface SlowOption {
  signal?: AbortSignal;
  onSlowServer?: () => void;
  idempotencyKey?: string;
}

export function fetchHealth(options: SlowOption = {}): Promise<HealthResponse> {
  return requestJson("/api/health", HealthResponseSchema, {
    method: "GET",
    timeoutMs: COLD_START_TIMEOUT_MS,
    ...options,
  });
}

/**
 * Silently wakes a sleeping free-tier API + database connection pool before
 * the user submits the registration or sign-in form. Retries up to twice on
 * transient gateway responses (502/503/504) with bounded jittered backoff.
 */
export async function warmUpServer(
  options: SlowOption = {},
): Promise<HealthResponse> {
  let attempt = 0;
  for (;;) {
    try {
      return await fetchHealth(options);
    } catch (error) {
      attempt += 1;
      if (
        attempt > 2 ||
        options.signal?.aborted ||
        !(error instanceof ApiClientError) ||
        (error.status !== 502 && error.status !== 503 && error.status !== 504) ||
        error.code === "API_PROXY_MISCONFIGURED"
      ) {
        throw error;
      }
      const base = Math.min(WARMUP_RETRY_MAX_MS, WARMUP_RETRY_BASE_MS * attempt);
      const jitter = Math.floor(Math.random() * 500);
      await waitWithSignal(base + jitter, options.signal);
    }
  }
}

export function fetchMe(options: SlowOption = {}): Promise<MeResponse> {
  return requestJson("/api/me", MeResponseSchema, {
    method: "GET",
    timeoutMs: COLD_START_TIMEOUT_MS,
    ...options,
  });
}

export function updateProfile(
  input: UpdateProfileRequest,
  options: SlowOption = {},
): Promise<MeResponse> {
  return requestJson("/api/me", MeResponseSchema, {
    method: "PATCH",
    body: input,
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

export function fetchAuthProviders(
  options: SlowOption = {},
): Promise<AuthProvidersResponse> {
  return requestJson("/api/auth/providers", AuthProvidersResponseSchema, {
    method: "GET",
    ...options,
  });
}

export function getGoogleAuthStartUrl(): string {
  return buildApiUrl("/api/auth/google/start");
}

export function getGoogleDeleteReauthUrl(): string {
  return buildApiUrl("/api/auth/google/start?intent=reauth_delete");
}

export function requestPasswordReset(
  input: ForgotPasswordRequest,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson("/api/auth/forgot-password", OkResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function confirmPasswordReset(
  input: ResetPasswordRequest,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson("/api/auth/reset-password", OkResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function completeGoogleMfa(
  input: GoogleMfaVerifyRequest,
  options: SlowOption = {},
): Promise<MeResponse> {
  return requestJson("/api/auth/google/mfa", MeResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function startTwoFactorSetup(
  input: TotpSetupRequest = {},
  options: SlowOption = {},
): Promise<TotpSetupResponse> {
  return requestJson("/api/auth/2fa/setup", TotpSetupResponseSchema, {
    method: "POST",
    body: input,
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

export function regenerateRecoveryCodes(
  input: TotpRegenerateRecoveryCodesRequest,
  options: SlowOption = {},
): Promise<TotpRegenerateRecoveryCodesResponse> {
  return requestJson(
    "/api/auth/2fa/recovery-codes/regenerate",
    TotpRegenerateRecoveryCodesResponseSchema,
    {
      method: "POST",
      body: input,
      ...options,
    },
  );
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

export function listSessions(
  options: SlowOption = {},
): Promise<SessionsListResponse> {
  return requestJson("/api/me/sessions", SessionsListResponseSchema, {
    method: "GET",
    ...options,
  });
}

export function revokeOtherSessions(
  options: SlowOption = {},
): Promise<RevokeSessionsResponse> {
  return requestJson(
    "/api/me/sessions/revoke-others",
    RevokeSessionsResponseSchema,
    {
      method: "POST",
      ...options,
    },
  );
}

export function revokeSessionById(
  id: string,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson(`/api/me/sessions/${id}`, OkResponseSchema, {
    method: "DELETE",
    ...options,
  });
}

export function listSecurityEvents(
  options: SlowOption = {},
): Promise<SecurityEventsListResponse> {
  return requestJson(
    "/api/me/security-events",
    SecurityEventsListResponseSchema,
    {
      method: "GET",
      ...options,
    },
  );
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

// Accounts
export function listAccounts(
  options: SlowOption = {},
): Promise<AccountsListResponse> {
  return requestJson("/api/accounts", AccountsListResponseSchema, {
    method: "GET",
    ...options,
  });
}

export function createAccount(
  input: CreateAccountRequest,
  options: SlowOption = {},
): Promise<AccountResponse> {
  return requestJson("/api/accounts", AccountResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function updateAccount(
  id: string,
  input: UpdateAccountRequest,
  options: SlowOption = {},
): Promise<AccountResponse> {
  return requestJson(`/api/accounts/${id}`, AccountResponseSchema, {
    method: "PATCH",
    body: input,
    ...options,
  });
}

export function deleteAccount(
  id: string,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson(`/api/accounts/${id}`, OkResponseSchema, {
    method: "DELETE",
    ...options,
  });
}

// Categories
export function listCategories(
  options: SlowOption = {},
): Promise<CategoriesListResponse> {
  return requestJson("/api/categories", CategoriesListResponseSchema, {
    method: "GET",
    ...options,
  });
}

export function createCategory(
  input: CreateCategoryRequest,
  options: SlowOption = {},
): Promise<CategoryResponse> {
  return requestJson("/api/categories", CategoryResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function deleteCategory(
  id: string,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson(`/api/categories/${id}`, OkResponseSchema, {
    method: "DELETE",
    ...options,
  });
}

// Transactions & Paired Transfers
export function listTransactions(
  query: Partial<TransactionListQuery> = {},
  options: SlowOption = {},
): Promise<TransactionsListResponse> {
  const params = new URLSearchParams();
  if (query.accountId) params.set("accountId", query.accountId);
  if (query.month) params.set("month", query.month);
  if (query.type) params.set("type", query.type);
  if (query.q && query.q.trim().length > 0) params.set("q", query.q.trim());
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  const qs = params.toString();
  return requestJson(
    qs ? `/api/transactions?${qs}` : "/api/transactions",
    TransactionsListResponseSchema,
    {
      method: "GET",
      ...options,
    },
  );
}

export function createTransaction(
  input: CreateTransactionRequest,
  options: SlowOption = {},
): Promise<TransactionResponse> {
  return requestJson("/api/transactions", TransactionResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function createTransfer(
  input: CreateTransferRequest,
  options: SlowOption = {},
): Promise<TransferResponse> {
  return requestJson("/api/transactions/transfer", TransferResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function updateTransaction(
  id: string,
  input: UpdateTransactionRequest,
  options: SlowOption = {},
): Promise<TransactionResponse> {
  return requestJson(`/api/transactions/${id}`, TransactionResponseSchema, {
    method: "PATCH",
    body: input,
    ...options,
  });
}

export function deleteTransaction(
  id: string,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson(`/api/transactions/${id}`, OkResponseSchema, {
    method: "DELETE",
    ...options,
  });
}

// Recurring Bills & Installments
export function listRecurringBills(
  options: SlowOption = {},
): Promise<RecurringBillsListResponse> {
  return requestJson("/api/recurring-bills", RecurringBillsListResponseSchema, {
    method: "GET",
    ...options,
  });
}

export function createRecurringBill(
  input: CreateRecurringBillRequest,
  options: SlowOption = {},
): Promise<RecurringBillResponse> {
  return requestJson("/api/recurring-bills", RecurringBillResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function updateRecurringBill(
  id: string,
  input: UpdateRecurringBillRequest,
  options: SlowOption = {},
): Promise<RecurringBillResponse> {
  return requestJson(`/api/recurring-bills/${id}`, RecurringBillResponseSchema, {
    method: "PATCH",
    body: input,
    ...options,
  });
}

export function deleteRecurringBill(
  id: string,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson(`/api/recurring-bills/${id}`, OkResponseSchema, {
    method: "DELETE",
    ...options,
  });
}

export function payRecurringBill(
  id: string,
  input: PayRecurringBillRequest,
  options: SlowOption = {},
): Promise<PayRecurringBillResponse> {
  return requestJson(
    `/api/recurring-bills/${id}/pay`,
    PayRecurringBillResponseSchema,
    {
      method: "POST",
      body: input,
      ...options,
    },
  );
}

// Dashboard Summary
export function fetchDashboardSummary(
  query: Partial<DashboardSummaryQuery> = {},
  options: SlowOption = {},
): Promise<DashboardSummaryResponse> {
  const params = new URLSearchParams();
  if (query.month) params.set("month", query.month);
  if (query.asOf) params.set("asOf", query.asOf);
  const qs = params.toString();
  return requestJson(
    qs ? `/api/dashboard/summary?${qs}` : "/api/dashboard/summary",
    DashboardSummaryResponseSchema,
    {
      method: "GET",
      ...options,
    },
  );
}

// Monthly Budgets
export function listBudgets(
  month: string,
  options: SlowOption = {},
): Promise<BudgetsListResponse> {
  const params = new URLSearchParams({ month });
  return requestJson(
    `/api/budgets?${params.toString()}`,
    BudgetsListResponseSchema,
    {
      method: "GET",
      ...options,
    },
  );
}

export function createBudget(
  input: CreateBudgetRequest,
  options: SlowOption = {},
): Promise<BudgetResponse> {
  return requestJson("/api/budgets", BudgetResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function updateBudget(
  id: string,
  input: UpdateBudgetRequest,
  options: SlowOption = {},
): Promise<BudgetResponse> {
  return requestJson(`/api/budgets/${id}`, BudgetResponseSchema, {
    method: "PATCH",
    body: input,
    ...options,
  });
}

export function deleteBudget(
  id: string,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson(`/api/budgets/${id}`, OkResponseSchema, {
    method: "DELETE",
    ...options,
  });
}

// Data Export (JSON / CSV download via credentialed fetch + Blob URL)
export async function downloadExportFile(
  format: "json" | "csv",
  dataset: ExportDataset = "transactions",
): Promise<string> {
  const path =
    format === "json"
      ? "/api/export/json"
      : `/api/export/csv?dataset=${encodeURIComponent(dataset)}`;

  const response = await fetch(buildApiUrl(path), {
    method: "GET",
    credentials: "include",
    headers: {
      Accept: format === "json" ? "application/json" : "text/csv",
    },
  });

  if (!response.ok) {
    const errJson: unknown = await response.json().catch(() => null);
    const parsedError = ApiErrorResponseSchema.safeParse(errJson);
    if (parsedError.success) {
      throw new ApiClientError(
        response.status,
        parsedError.data.error.code,
        parsedError.data.error.message,
      );
    }
    throw new ApiClientError(
      response.status,
      "EXPORT_FAILED",
      "Could not export your data right now.",
    );
  }

  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="([^"]+)"/.exec(disposition);
  const fallbackName =
    format === "json"
      ? `${BRAND.slug}-backup.json`
      : `${BRAND.slug}-${dataset}.csv`;
  const filename = match?.[1] ?? fallbackName;

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  globalThis.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);

  return filename;
}

export function changePassword(
  input: ChangePasswordRequest,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson("/api/me/password", OkResponseSchema, {
    method: "POST",
    body: input,
    ...options,
  });
}

export function deleteOwnAccount(
  input: DeleteAccountRequest,
  options: SlowOption = {},
): Promise<OkResponse> {
  return requestJson("/api/me", OkResponseSchema, {
    method: "DELETE",
    body: input,
    ...options,
  });
}

export function importBackup(
  input: ImportBackupRequest,
  options: SlowOption = {},
): Promise<ImportBackupResponse> {
  return requestJson("/api/export/import", ImportBackupResponseSchema, {
    method: "POST",
    body: input,
    timeoutMs: 45_000,
    ...options,
  });
}
