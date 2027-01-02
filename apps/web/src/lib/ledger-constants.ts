import type { AccountType, CategoryKind } from "@finance-tracker/shared";

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  e_wallet: "E-wallet",
  bank: "Bank",
  cash: "Cash",
  savings: "Savings",
  credit: "Credit card",
  other: "Other",
};

export const ACCOUNT_TYPE_OPTIONS: ReadonlyArray<{
  value: AccountType;
  label: string;
}> = [
  { value: "e_wallet", label: ACCOUNT_TYPE_LABELS.e_wallet },
  { value: "bank", label: ACCOUNT_TYPE_LABELS.bank },
  { value: "cash", label: ACCOUNT_TYPE_LABELS.cash },
  { value: "savings", label: ACCOUNT_TYPE_LABELS.savings },
  { value: "credit", label: ACCOUNT_TYPE_LABELS.credit },
  { value: "other", label: ACCOUNT_TYPE_LABELS.other },
];

export const STARTER_CATEGORIES: ReadonlyArray<{
  name: string;
  kind: CategoryKind;
}> = [
  { name: "Food & Groceries", kind: "expense" },
  { name: "Bills & Utilities", kind: "expense" },
  { name: "Transport", kind: "expense" },
  { name: "Salary", kind: "income" },
];

export type LimitTone = "calm" | "warn" | "over";

export const HATCHED_TONE_CLASSES: Record<LimitTone, string> = {
  calm: "bar-hatched-primary",
  warn: "bar-hatched-warning",
  over: "bar-hatched-destructive",
};
