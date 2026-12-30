import type { DashboardSummaryResponse } from "@finance-tracker/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DashboardView } from "../dashboard/dashboard-view";
import { DataExportPanel } from "../security/data-export-panel";
import { TrustDialogs } from "../security/trust-dialogs";
import {
  HatchedLimitBar,
  PaydayMarginGauge,
  SegmentedShareBar,
} from "../ui/data-viz";
import { EditorialDialog } from "../ui/dialog";

function makeSummary(overrides: Partial<DashboardSummaryResponse> = {}): DashboardSummaryResponse {
  return {
    asOfDate: "2027-01-10",
    month: "2027-01",
    currency: "PHP",
    payCycleNextDate: "2027-01-05",
    daysUntilPayday: -5,
    safeToSpend: {
      liquidBalanceMinor: 500_000,
      reservedBillsMinor: 100_000,
      safeToSpendMinor: 400_000,
      dueBillsCount: 1,
    },
    excludedLiquidCurrencies: [],
    upcomingBills: [],
    accounts: [],
    cashflow: {
      month: "2027-01",
      incomeMinor: 500_000,
      expenseMinor: 100_000,
      adjustmentMinor: 0,
      netCashflowMinor: 400_000,
    },
    cashflowHistory: [
      {
        month: "2027-01",
        incomeMinor: 500_000,
        expenseMinor: 100_000,
        adjustmentMinor: 0,
        netCashflowMinor: 400_000,
      },
    ],
    ...overrides,
  };
}

describe("SSR component render smoke tests", () => {
  it("renders PaydayMarginGauge, HatchedLimitBar, and SegmentedShareBar with accessible roles", () => {
    const gaugeHtml = renderToStaticMarkup(
      createElement(PaydayMarginGauge, {
        marginPct: 62,
        isNegative: false,
        subtitle: "left before payday",
        ariaLabel: "62% left before payday",
      }),
    );
    expect(gaugeHtml).toContain('role="img"');
    expect(gaugeHtml).toContain("62%");

    const barHtml = renderToStaticMarkup(
      createElement(HatchedLimitBar, {
        spentMinor: 75_000,
        limitMinor: 100_000,
        utilizationPct: 75,
        tone: "calm",
        ariaLabel: "Food budget 75% used",
        leftLabel: "PHP 750.00 spent",
        rightLabel: "PHP 250.00 left",
      }),
    );
    expect(barHtml).toContain('role="progressbar"');
    expect(barHtml).toContain('aria-valuenow="75"');

    const shareHtml = renderToStaticMarkup(
      createElement(SegmentedShareBar, {
        currency: "PHP",
        ariaLabel: "Account balances",
        segments: [
          {
            id: "a",
            label: "GCash",
            valueMinor: 300_000,
            sharePct: 60,
            tone: "primary",
          },
          {
            id: "b",
            label: "Bank",
            valueMinor: 200_000,
            sharePct: 40,
            tone: "muted",
          },
        ],
      }),
    );
    expect(shareHtml).toContain("GCash");
    expect(shareHtml).toContain("60%");
  });

  it("renders EditorialDialog and TrustDialogs self-service deletion copy", () => {
    const dialogHtml = renderToStaticMarkup(
      createElement(EditorialDialog, {
        open: true,
        onClose: () => undefined,
        title: "Confirm action",
        description: "Review details before saving.",
        children: createElement("p", null, "Dialog content"),
      }),
    );
    expect(dialogHtml).toContain("<dialog");
    expect(dialogHtml).toContain("Confirm action");
    expect(dialogHtml).toContain("Dialog content");

    const privacyHtml = renderToStaticMarkup(
      createElement(TrustDialogs, {
        activeDialog: "privacy",
        onClose: () => undefined,
      }),
    );
    expect(privacyHtml).toContain("Security &amp; preferences");
    expect(privacyHtml).not.toContain("deployment administrator");
  });

  it("renders overdue payday warning banner with Advance payday action on DashboardView", () => {
    const html = renderToStaticMarkup(
      createElement(DashboardView, {
        summary: makeSummary(),
        allBills: [],
        budgetsData: null,
        recentTransactions: [],
        loading: false,
        onRefresh: async () => undefined,
        onGoToTransactions: () => undefined,
        onViewAllTransactions: () => undefined,
        onGoToAccounts: () => undefined,
        onGoToBudgets: () => undefined,
        onGoToSecurity: () => undefined,
        onAdvancePayday: async () => undefined,
        onInspectAccount: () => undefined,
      }),
    );
    expect(html).toContain("Payday date passed (2027-01-05)");
    expect(html).toContain("Advance payday");
    expect(html).toContain("Edit date");
  });

  it("renders DataExportPanel with export and JSON backup restore controls", () => {
    const html = renderToStaticMarkup(createElement(DataExportPanel));
    expect(html).toContain("Restore from JSON backup");
    expect(html).toContain("Choose backup");
  });
});
