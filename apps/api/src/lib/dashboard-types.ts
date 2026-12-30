import type {
  DashboardSummaryResponse,
  RecurringBill,
  RecurringBillStatus,
  Transaction,
} from "@finance-tracker/shared";

export interface DashboardRepository {
  // Recurring bills & installments
  listRecurringBills(userId: string): Promise<RecurringBill[]>;
  findRecurringBillById(
    userId: string,
    billId: string,
  ): Promise<RecurringBill | null>;
  createRecurringBill(input: {
    userId: string;
    accountId: string | null;
    currency?: string;
    name: string;
    amountMinor: number;
    dueDay: number;
    nextDueDate: string;
    remainingInstallments: number | null;
  }): Promise<RecurringBill>;
  updateRecurringBill(input: {
    userId: string;
    billId: string;
    accountId?: string | null;
    name?: string;
    amountMinor?: number;
    dueDay?: number;
    nextDueDate?: string;
    remainingInstallments?: number | null;
    status?: RecurringBillStatus;
  }): Promise<RecurringBill | null>;
  deleteRecurringBill(userId: string, billId: string): Promise<boolean>;
  payRecurringBill(input: {
    userId: string;
    billId: string;
    accountId?: string | null;
    categoryId?: string | null;
    paidOn: string;
    expectedNextDueDate?: string;
    recordTransaction: boolean;
  }): Promise<{ bill: RecurringBill; transaction: Transaction | null } | null>;

  // Dashboard summary
  getDashboardSummary(input: {
    userId: string;
    month: string;
    asOfDate: string;
  }): Promise<DashboardSummaryResponse>;
}
