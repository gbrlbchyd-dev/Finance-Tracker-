import type {
  CashflowSummary,
  CurrencyCashflowSummary,
  Transaction,
} from "@finance-tracker/shared";

export type TransactionSortMode = "newest" | "oldest" | "largest";

export interface DailyLedgerTotal {
  netMinor: number;
  netByCurrency: Record<string, number>;
  hasCashflow: boolean;
  hasTransfer: boolean;
  hasOtherCurrency: boolean;
}

export interface TransactionDateGroup {
  date: string;
  entries: Transaction[];
  dailyTotal: DailyLedgerTotal | undefined;
}

export function buildDuplicateTransactionIds(
  transactions: ReadonlyArray<Transaction>,
): Set<string> {
  const counts = new Map<string, number>();
  for (const tx of transactions) {
    const key = `${tx.occurredOn}|${tx.accountId}|${tx.amountMinor}|${(tx.note ?? "").trim().toLowerCase()}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const duplicateIds = new Set<string>();
  for (const tx of transactions) {
    const key = `${tx.occurredOn}|${tx.accountId}|${tx.amountMinor}|${(tx.note ?? "").trim().toLowerCase()}`;
    if ((counts.get(key) ?? 0) >= 2) {
      duplicateIds.add(tx.id);
    }
  }
  return duplicateIds;
}

export function computeDailyLedgerTotals(
  transactions: ReadonlyArray<Transaction>,
  summaryCurrency: string,
): Map<string, DailyLedgerTotal> {
  const totalsByDate = new Map<string, DailyLedgerTotal>();
  for (const tx of transactions) {
    let total = totalsByDate.get(tx.occurredOn);
    if (!total) {
      total = {
        netMinor: 0,
        netByCurrency: {},
        hasCashflow: false,
        hasTransfer: false,
        hasOtherCurrency: false,
      };
      totalsByDate.set(tx.occurredOn, total);
    }
    if (tx.type === "transfer_in" || tx.type === "transfer_out") {
      total.hasTransfer = true;
      continue;
    }
    const delta =
      tx.type === "income" || tx.type === "adjustment"
        ? tx.amountMinor
        : tx.type === "expense"
          ? -tx.amountMinor
          : 0;
    total.netByCurrency[tx.accountCurrency] =
      (total.netByCurrency[tx.accountCurrency] ?? 0) + delta;

    if (tx.accountCurrency !== summaryCurrency) {
      total.hasOtherCurrency = true;
      continue;
    }
    total.hasCashflow = true;
    total.netMinor += delta;
  }
  return totalsByDate;
}

/**
 * Sorts transactions safely. When `sortMode === "largest"` and multiple
 * currencies appear, groups by currency (preferred currency first, then ISO
 * code) so unlike minor units (e.g. PHP centavos vs JPY yen) are never compared
 * directly.
 */
export function sortTransactions(
  transactions: ReadonlyArray<Transaction>,
  sortMode: TransactionSortMode,
  preferredCurrency?: string,
): Transaction[] {
  return [...transactions].sort((a, b) => {
    if (sortMode === "oldest") {
      return (
        a.occurredOn.localeCompare(b.occurredOn) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id)
      );
    }
    if (sortMode === "largest") {
      if (a.accountCurrency !== b.accountCurrency) {
        if (preferredCurrency) {
          if (a.accountCurrency === preferredCurrency) return -1;
          if (b.accountCurrency === preferredCurrency) return 1;
        }
        return a.accountCurrency.localeCompare(b.accountCurrency);
      }
      return (
        Math.abs(b.amountMinor) - Math.abs(a.amountMinor) ||
        b.occurredOn.localeCompare(a.occurredOn) ||
        b.createdAt.localeCompare(a.createdAt) ||
        b.id.localeCompare(a.id)
      );
    }
    return (
      b.occurredOn.localeCompare(a.occurredOn) ||
      b.createdAt.localeCompare(a.createdAt) ||
      b.id.localeCompare(a.id)
    );
  });
}

export function groupTransactionsByDate(
  transactions: ReadonlyArray<Transaction>,
  dailyTotalsByDate: ReadonlyMap<string, DailyLedgerTotal>,
): TransactionDateGroup[] {
  const groups: TransactionDateGroup[] = [];
  for (const tx of transactions) {
    const last = groups[groups.length - 1];
    if (last && last.date === tx.occurredOn) {
      last.entries.push(tx);
    } else {
      groups.push({
        date: tx.occurredOn,
        entries: [tx],
        dailyTotal: dailyTotalsByDate.get(tx.occurredOn),
      });
    }
  }
  return groups;
}

export function computeLocalSummary(
  transactions: ReadonlyArray<Transaction>,
  summaryCurrency: string,
): CashflowSummary {
  return transactions.reduce<CashflowSummary>(
    (acc, tx) => {
      if (tx.accountCurrency !== summaryCurrency) return acc;
      if (tx.type === "income") {
        acc.incomeMinor += tx.amountMinor;
        acc.netCashflowMinor += tx.amountMinor;
      } else if (tx.type === "expense") {
        acc.expenseMinor += tx.amountMinor;
        acc.netCashflowMinor -= tx.amountMinor;
      } else if (tx.type === "adjustment") {
        acc.adjustmentMinor += tx.amountMinor;
        acc.netCashflowMinor += tx.amountMinor;
      }
      return acc;
    },
    {
      incomeMinor: 0,
      expenseMinor: 0,
      adjustmentMinor: 0,
      netCashflowMinor: 0,
    },
  );
}

export function computeLocalSummariesByCurrency(
  transactions: ReadonlyArray<Transaction>,
): CurrencyCashflowSummary[] {
  const byCurrency = new Map<string, CurrencyCashflowSummary>();
  for (const tx of transactions) {
    if (tx.type === "transfer_in" || tx.type === "transfer_out") {
      continue;
    }
    let summary = byCurrency.get(tx.accountCurrency);
    if (!summary) {
      summary = {
        currency: tx.accountCurrency,
        incomeMinor: 0,
        expenseMinor: 0,
        adjustmentMinor: 0,
        netCashflowMinor: 0,
      };
      byCurrency.set(tx.accountCurrency, summary);
    }
    if (tx.type === "income") {
      summary.incomeMinor += tx.amountMinor;
      summary.netCashflowMinor += tx.amountMinor;
    } else if (tx.type === "expense") {
      summary.expenseMinor += tx.amountMinor;
      summary.netCashflowMinor -= tx.amountMinor;
    } else if (tx.type === "adjustment") {
      summary.adjustmentMinor += tx.amountMinor;
      summary.netCashflowMinor += tx.amountMinor;
    }
  }
  return [...byCurrency.values()].sort((a, b) =>
    a.currency.localeCompare(b.currency),
  );
}
