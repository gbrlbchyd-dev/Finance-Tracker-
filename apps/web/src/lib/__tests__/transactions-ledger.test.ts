import type { Transaction } from "@finance-tracker/shared";
import { describe, expect, it } from "vitest";
import {
  buildDuplicateTransactionIds,
  computeDailyLedgerTotals,
  computeLocalSummariesByCurrency,
  computeLocalSummary,
  groupTransactionsByDate,
  sortTransactions,
} from "../transactions-ledger";

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: overrides.id ?? "11111111-1111-4111-8111-111111111111",
    accountId: overrides.accountId ?? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    accountName: overrides.accountName ?? "GCash",
    accountCurrency: overrides.accountCurrency ?? "PHP",
    categoryId: overrides.categoryId ?? null,
    categoryName: overrides.categoryName ?? null,
    type: overrides.type ?? "expense",
    amountMinor: overrides.amountMinor ?? 10_000,
    occurredOn: overrides.occurredOn ?? "2026-12-28",
    note: overrides.note ?? "Coffee",
    transferPairId: overrides.transferPairId ?? null,
    recurringBillId: overrides.recurringBillId ?? null,
    createdAt: overrides.createdAt ?? "2026-12-28T09:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-28T09:00:00.000Z",
  };
}

describe("transactions-ledger helpers", () => {
  it("flags possible duplicates matching date, account, amount, and normalized note", () => {
    const a = makeTx({ id: "tx-a", note: "  Coffee  " });
    const b = makeTx({ id: "tx-b", note: "coffee" });
    const c = makeTx({ id: "tx-c", amountMinor: 20_000 });

    const dups = buildDuplicateTransactionIds([a, b, c]);
    expect(dups.has("tx-a")).toBe(true);
    expect(dups.has("tx-b")).toBe(true);
    expect(dups.has("tx-c")).toBe(false);
  });

  it("excludes transfers and non-matching currencies from base summary while grouping netByCurrency", () => {
    const txs = [
      makeTx({ id: "1", type: "income", amountMinor: 100_000, occurredOn: "2026-12-28" }),
      makeTx({ id: "2", type: "expense", amountMinor: 35_000, occurredOn: "2026-12-28" }),
      makeTx({ id: "3", type: "adjustment", amountMinor: -5_000, occurredOn: "2026-12-28" }),
      makeTx({ id: "4", type: "transfer_out", amountMinor: 20_000, occurredOn: "2026-12-28" }),
      makeTx({
        id: "5",
        type: "expense",
        amountMinor: 1_500,
        accountCurrency: "USD",
        occurredOn: "2026-12-28",
      }),
    ];

    const daily = computeDailyLedgerTotals(txs, "PHP").get("2026-12-28");
    expect(daily).toEqual({
      netMinor: 60_000,
      netByCurrency: { PHP: 60_000, USD: -1_500 },
      hasCashflow: true,
      hasTransfer: true,
      hasOtherCurrency: true,
    });

    expect(computeLocalSummary(txs, "PHP")).toEqual({
      incomeMinor: 100_000,
      expenseMinor: 35_000,
      adjustmentMinor: -5_000,
      netCashflowMinor: 60_000,
    });

    expect(computeLocalSummariesByCurrency(txs)).toEqual([
      {
        currency: "PHP",
        incomeMinor: 100_000,
        expenseMinor: 35_000,
        adjustmentMinor: -5_000,
        netCashflowMinor: 60_000,
      },
      {
        currency: "USD",
        incomeMinor: 0,
        expenseMinor: 1_500,
        adjustmentMinor: 0,
        netCashflowMinor: -1_500,
      },
    ]);
  });

  it("sorts newest, oldest, and largest amounts and groups contiguous dates", () => {
    const tx1 = makeTx({ id: "a", occurredOn: "2026-12-26", amountMinor: 5_000 });
    const tx2 = makeTx({ id: "b", occurredOn: "2026-12-28", amountMinor: 1_000 });
    const tx3 = makeTx({ id: "c", occurredOn: "2026-12-28", amountMinor: 20_000 });

    expect(sortTransactions([tx1, tx2, tx3], "newest").map((t) => t.id)).toEqual([
      "c",
      "b",
      "a",
    ]);
    expect(sortTransactions([tx1, tx2, tx3], "oldest").map((t) => t.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(sortTransactions([tx1, tx2, tx3], "largest").map((t) => t.id)).toEqual([
      "c",
      "a",
      "b",
    ]);

    const sorted = sortTransactions([tx1, tx2, tx3], "newest");
    const totals = computeDailyLedgerTotals(sorted, "PHP");
    const groups = groupTransactionsByDate(sorted, totals);
    expect(groups.map((g) => [g.date, g.entries.length])).toEqual([
      ["2026-12-28", 2],
      ["2026-12-26", 1],
    ]);
  });

  it("groups mixed currencies without comparing raw minor units when sorting by largest", () => {
    const phpSmall = makeTx({ id: "php-s", accountCurrency: "PHP", amountMinor: 5_000 });
    const phpLarge = makeTx({ id: "php-l", accountCurrency: "PHP", amountMinor: 25_000 });
    const jpy = makeTx({ id: "jpy", accountCurrency: "JPY", amountMinor: 99_999 });
    const usd = makeTx({ id: "usd", accountCurrency: "USD", amountMinor: 2_000 });

    expect(
      sortTransactions([jpy, phpSmall, usd, phpLarge], "largest", "PHP").map(
        (t) => t.id,
      ),
    ).toEqual(["php-l", "php-s", "jpy", "usd"]);
  });
});
