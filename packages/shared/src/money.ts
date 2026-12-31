import { getCurrencyMinorUnits } from "./iso.js";

export type LedgerEntryType =
  | "income"
  | "expense"
  | "transfer_in"
  | "transfer_out"
  | "adjustment";

export interface BalanceEntry {
  type: LedgerEntryType;
  amountMinor: number;
}

export interface CashflowEntry {
  type: LedgerEntryType;
  amountMinor: number;
  occurredOn: string;
}

export interface SafeToSpendBill {
  amountMinor: number;
  nextDueDate: string;
  status: "active" | "paused" | "completed";
}

export interface SafeToSpendInput {
  liquidBalanceMinor: number;
  upcomingBills: readonly SafeToSpendBill[];
  nextPaydayDate: string | null;
  includeOverdue?: boolean;
  asOfDate?: string;
}

export interface SafeToSpendResult {
  liquidBalanceMinor: number;
  reservedBillsMinor: number;
  safeToSpendMinor: number;
  dueBillsCount: number;
}

export interface MonthlyCashflowResult {
  month: string;
  incomeMinor: number;
  expenseMinor: number;
  adjustmentMinor: number;
  netCashflowMinor: number;
}

function assertSafeMinorInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer minor-unit amount`);
  }
}

/**
 * Exact string-based decimal-to-minor-unit converter (avoids IEEE-754 float errors).
 * Respects ISO 4217 decimal places (e.g., 2 for PHP/USD, 0 for JPY, 3 for KWD).
 */
export function parseToMinor(raw: string, currency: string): number | null {
  const cleaned = raw.trim().replace(/,/g, "");
  if (cleaned.length === 0) {
    return null;
  }

  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) {
    return null;
  }

  const sign = match[1] ?? "";
  const integerPart = match[2] ?? "0";
  const fractionPart = match[3] ?? "";
  const minorUnits = getCurrencyMinorUnits(currency);

  if (fractionPart.length > minorUnits) {
    return null;
  }

  const paddedFraction = fractionPart.padEnd(minorUnits, "0");
  const combined = BigInt(`${sign}${integerPart}${paddedFraction}`);

  if (
    combined < BigInt(Number.MIN_SAFE_INTEGER) ||
    combined > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    return null;
  }

  const result = Number(combined);
  return Object.is(result, -0) ? 0 : result;
}

export interface FormatMinorOptions {
  locale?: string;
  showCode?: boolean;
}

/**
 * Selects the best mobile keyboard inputMode for monetary inputs:
 * - `"text"` when negative signs are allowed (iOS decimal keypad omits `-`)
 * - `"numeric"` for zero-decimal currencies (e.g., JPY, KRW, VND)
 * - `"decimal"` otherwise
 */
export function getAmountInputMode(
  currency: string,
  allowNegative = false,
): "text" | "numeric" | "decimal" {
  if (allowNegative) {
    return "text";
  }
  return getCurrencyMinorUnits(currency) === 0 ? "numeric" : "decimal";
}

/**
 * Formats an integer minor-unit amount using ISO 4217 precision without
 * floating-point arithmetic drift. Pass `{ showCode: true }` in mixed-currency
 * views so codes like `USD` and `PHP` are never ambiguous.
 */
export function formatMinor(
  amountMinor: number,
  currency: string,
  localeOrOptions: string | FormatMinorOptions = "en-PH",
): string {
  assertSafeMinorInteger(amountMinor, "amountMinor");
  const locale =
    typeof localeOrOptions === "string"
      ? localeOrOptions
      : (localeOrOptions.locale ?? "en-PH");
  const showCode =
    typeof localeOrOptions === "object" && Boolean(localeOrOptions.showCode);
  const normalizedCurrency = currency.trim().toUpperCase();
  const minorUnits = getCurrencyMinorUnits(normalizedCurrency);
  const divisor = 10 ** minorUnits;
  const numericValue = amountMinor / divisor;

  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: normalizedCurrency,
    currencyDisplay: showCode ? "code" : "symbol",
    minimumFractionDigits: minorUnits,
    maximumFractionDigits: minorUnits,
  }).format(numericValue);
}

/**
 * Formats an integer minor-unit amount as a plain editable decimal string
 * (no currency symbol or grouping commas), suitable for form inputs.
 */
export function minorToPlainDecimal(
  amountMinor: number,
  currency: string,
): string {
  assertSafeMinorInteger(amountMinor, "amountMinor");
  const minorUnits = getCurrencyMinorUnits(currency);
  const isNegative = amountMinor < 0;
  const abs = BigInt(amountMinor < 0 ? -amountMinor : amountMinor).toString();

  if (minorUnits === 0) {
    return isNegative ? `-${abs}` : abs;
  }

  const padded = abs.padStart(minorUnits + 1, "0");
  const intPart = padded.slice(0, padded.length - minorUnits);
  const fracPart = padded.slice(padded.length - minorUnits);
  return `${isNegative ? "-" : ""}${intPart}.${fracPart}`;
}

/**
 * Computes exact account balance from opening balance + ledger entries.
 */
export function calculateAccountBalance(
  openingBalanceMinor: number,
  entries: readonly BalanceEntry[],
): number {
  assertSafeMinorInteger(openingBalanceMinor, "openingBalanceMinor");
  let total = BigInt(openingBalanceMinor);

  for (const entry of entries) {
    assertSafeMinorInteger(entry.amountMinor, "entry.amountMinor");
    const amount = BigInt(entry.amountMinor);
    switch (entry.type) {
      case "income":
      case "transfer_in":
      case "adjustment":
        total += amount;
        break;
      case "expense":
      case "transfer_out":
        total -= amount;
        break;
    }
  }

  const numeric = Number(total);
  assertSafeMinorInteger(numeric, "accountBalanceMinor");
  return numeric;
}

/**
 * Computes monthly income, expense, adjustment, and net cashflow for YYYY-MM.
 * Paired transfers (transfer_in / transfer_out) are strictly excluded so
 * moving money between your own wallets never skews cashflow totals.
 */
export function calculateMonthlyCashflow(
  entries: readonly CashflowEntry[],
  month: string,
): MonthlyCashflowResult {
  let income = 0n;
  let expense = 0n;
  let adjustment = 0n;

  for (const entry of entries) {
    if (!entry.occurredOn.startsWith(`${month}-`)) {
      continue;
    }
    assertSafeMinorInteger(entry.amountMinor, "entry.amountMinor");
    const amount = BigInt(entry.amountMinor);
    switch (entry.type) {
      case "income":
        income += amount;
        break;
      case "expense":
        expense += amount;
        break;
      case "adjustment":
        adjustment += amount;
        break;
      case "transfer_in":
      case "transfer_out":
        // Transfers never affect income/expense totals.
        break;
    }
  }

  const incomeMinor = Number(income);
  const expenseMinor = Number(expense);
  const adjustmentMinor = Number(adjustment);
  const netCashflowMinor = Number(income - expense + adjustment);

  assertSafeMinorInteger(incomeMinor, "incomeMinor");
  assertSafeMinorInteger(expenseMinor, "expenseMinor");
  assertSafeMinorInteger(adjustmentMinor, "adjustmentMinor");
  assertSafeMinorInteger(netCashflowMinor, "netCashflowMinor");

  return {
    month,
    incomeMinor,
    expenseMinor,
    adjustmentMinor,
    netCashflowMinor,
  };
}

/**
 * Computes Safe-to-Spend:
 *   Total Liquid Balance − Active Bills & Installments Due Before Next Payday.
 *
 * Uses strict ISO 8601 lexicographical comparison on YYYY-MM-DD strings so
 * timezone drift can never shift a bill across the payday boundary.
 * Bills due strictly before nextPaydayDate (< nextPaydayDate) are reserved.
 */
export function calculateSafeToSpend(input: SafeToSpendInput): SafeToSpendResult {
  assertSafeMinorInteger(input.liquidBalanceMinor, "liquidBalanceMinor");
  const includeOverdue = input.includeOverdue ?? true;

  let reserved = 0n;
  let dueBillsCount = 0;

  if (input.nextPaydayDate) {
    for (const bill of input.upcomingBills) {
      if (bill.status !== "active") {
        continue;
      }
      if (bill.nextDueDate >= input.nextPaydayDate) {
        continue;
      }
      if (!includeOverdue && input.asOfDate && bill.nextDueDate < input.asOfDate) {
        continue;
      }
      assertSafeMinorInteger(bill.amountMinor, "bill.amountMinor");
      reserved += BigInt(bill.amountMinor);
      dueBillsCount += 1;
    }
  }

  const reservedBillsMinor = Number(reserved);
  const safeToSpendMinor = Number(BigInt(input.liquidBalanceMinor) - reserved);

  assertSafeMinorInteger(reservedBillsMinor, "reservedBillsMinor");
  assertSafeMinorInteger(safeToSpendMinor, "safeToSpendMinor");

  return {
    liquidBalanceMinor: input.liquidBalanceMinor,
    reservedBillsMinor,
    safeToSpendMinor,
    dueBillsCount,
  };
}
