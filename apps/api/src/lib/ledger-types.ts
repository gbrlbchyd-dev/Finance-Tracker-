import type {
  Account,
  AccountType,
  CashflowSummary,
  Category,
  CategoryKind,
  CurrencyCashflowSummary,
  NonTransferTransactionType,
  Transaction,
  TransactionTypeFilter,
} from "@finance-tracker/shared";

export interface LedgerRepository {
  // Accounts
  listAccounts(userId: string): Promise<Account[]>;
  findAccountById(userId: string, accountId: string): Promise<Account | null>;
  createAccount(input: {
    userId: string;
    name: string;
    type: AccountType;
    currency: string;
    openingBalanceMinor: number;
    isLiquid: boolean;
  }): Promise<Account>;
  updateAccount(input: {
    userId: string;
    accountId: string;
    name?: string;
    type?: AccountType;
    openingBalanceMinor?: number;
    isLiquid?: boolean;
  }): Promise<Account | null>;
  deleteAccount(userId: string, accountId: string): Promise<boolean>;

  // Categories
  listCategories(userId: string): Promise<Category[]>;
  findCategoryById(userId: string, categoryId: string): Promise<Category | null>;
  createCategory(input: {
    userId: string;
    name: string;
    kind: CategoryKind;
  }): Promise<Category>;
  updateCategory(input: {
    userId: string;
    categoryId: string;
    name?: string;
    kind?: CategoryKind;
  }): Promise<Category | null>;
  deleteCategory(userId: string, categoryId: string): Promise<boolean>;

  // Transactions & Paired Transfers
  listTransactions(input: {
    userId: string;
    accountId?: string;
    month?: string;
    type?: TransactionTypeFilter;
    q?: string;
    limit: number;
    offset: number;
  }): Promise<{
    transactions: Transaction[];
    summary: CashflowSummary;
    summariesByCurrency?: CurrencyCashflowSummary[];
    totalCount: number;
    hasMore: boolean;
  }>;
  createTransaction(input: {
    userId: string;
    accountId: string;
    categoryId: string | null;
    type: NonTransferTransactionType;
    amountMinor: number;
    occurredOn: string;
    note: string | null;
  }): Promise<Transaction>;
  createTransfer(input: {
    userId: string;
    fromAccountId: string;
    toAccountId: string;
    amountMinor: number;
    occurredOn: string;
    note: string | null;
  }): Promise<{
    transferPairId: string;
    outgoing: Transaction;
    incoming: Transaction;
  }>;
  updateTransaction(input: {
    userId: string;
    transactionId: string;
    accountId?: string;
    categoryId?: string | null;
    type?: NonTransferTransactionType;
    amountMinor?: number;
    occurredOn?: string;
    note?: string | null;
  }): Promise<Transaction | null>;
  deleteTransaction(userId: string, transactionId: string): Promise<boolean>;
}
