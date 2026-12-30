import type {
  Budget,
  BudgetsListResponse,
  ExportJsonResponse,
} from "@finance-tracker/shared";

export interface Slice5Repository {
  // Budgets
  listBudgets(userId: string, month: string): Promise<BudgetsListResponse>;
  createBudget(input: {
    userId: string;
    categoryId: string;
    currency?: string;
    month: string;
    limitMinor: number;
    rollover: boolean;
  }): Promise<Budget>;
  updateBudget(input: {
    userId: string;
    budgetId: string;
    limitMinor?: number;
    rollover?: boolean;
  }): Promise<Budget | null>;
  deleteBudget(userId: string, budgetId: string): Promise<boolean>;

  // Data portability export (safe fields only — never password hashes or TOTP secrets)
  getExportSnapshot(
    userId: string,
    exportedAtIso: string,
  ): Promise<ExportJsonResponse>;
}
