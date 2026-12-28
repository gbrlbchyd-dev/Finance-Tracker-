import type { AccountType, TransactionType } from "@finance-tracker/shared";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  CreditCard,
  Landmark,
  Layers,
  PiggyBank,
  SlidersHorizontal,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export const ICON_STROKE_WIDTH = 1.75;

export const ACCOUNT_TYPE_ICONS: Record<AccountType, LucideIcon> = {
  cash: Banknote,
  bank: Landmark,
  e_wallet: Wallet,
  savings: PiggyBank,
  credit: CreditCard,
  other: Layers,
};

export const TRANSACTION_TYPE_ICONS: Record<TransactionType, LucideIcon> = {
  income: ArrowDownLeft,
  expense: ArrowUpRight,
  transfer_in: ArrowLeftRight,
  transfer_out: ArrowLeftRight,
  adjustment: SlidersHorizontal,
};
