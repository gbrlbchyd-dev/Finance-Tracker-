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
  LoginResponseSchema,
  MeResponseSchema,
  OkResponseSchema,
  OnboardingCompleteResponseSchema,
  PayRecurringBillResponseSchema,
  RecurringBillResponseSchema,
  RecurringBillsListResponseSchema,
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
  type CreateAccountRequest,
  type CreateBudgetRequest,
  type CreateCategoryRequest,
  type CreateRecurringBillRequest,
  type CreateTransactionRequest,
  type CreateTransferRequest,
  type DashboardSummaryQuery,
  type DashboardSummaryResponse,
  type ExportDataset,
  type GoogleMfaVerifyRequest,
  type HealthResponse,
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
  type TotpDisableRequest,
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
const DEFAULT_TIMEOUT_MS = 75_000;
const WARMUP_RETRY_DELAY_MS = 2_500;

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
        "The app received a web page instead of API data. Verify the /api/* rewrite rule on your hosting service.",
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
        "The server is still waking up (free-tier cold starts can take up to a minute). Please try again.",
      );
    }
    if (options.signal?.aborted) {
      throw error;
    }
    if (error instanceof TypeError) {
      throw new ApiClientError(
        0,
        "NETWORK_ERROR",
        "Could not connect to the API. Check your internet connection or verify the API origin and /api/* rewrite configuration.",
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
}

export function fetchHealth(options: SlowOption = {}): Promise<HealthResponse> {
  return requestJson("/api/health", HealthResponseSchema, {
    method: "GET",
    ...options,
  });
}

/**
 * Silently wakes a sleeping free-tier API + database connection pool before
 * the user submits the registration or sign-in form. Retries once on transient
 * gateway responses (502/503/504).
 */
export async function warmUpServer(
  options: SlowOption = {},
): Promise<HealthResponse> {
  try {
    return await fetchHealth(options);
  } catch (error) {
    if (
      options.signal?.aborted ||
      !(error instanceof ApiClientError) ||
      (error.status !== 502 && error.status !== 503 && error.status !== 504) ||
      error.code === "API_PROXY_MISCONFIGURED"
    ) {
      throw error;
    }
    await waitWithSignal(WARMUP_RETRY_DELAY_MS, options.signal);
    return fetchHealth(options);
  }
}

export function fetchMe(options: SlowOption = {}): Promise<MeResponse> {
  return requestJson("/api/me", MeResponseSchema, {
    method: "GET",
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
