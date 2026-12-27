import type {
  AccountType,
  OnboardingAccount,
  OnboardingRecurringBill,
} from "@finance-tracker/shared";
import type { UserRecord } from "./auth-types.js";

export interface CompleteOnboardingInput {
  userId: string;
  defaultCurrency: string;
  payCycleNextDate: string;
  account: {
    name: string;
    type: AccountType;
    currency: string;
    openingBalanceMinor: number;
    isLiquid: boolean;
  };
  recurringBill: {
    name: string;
    amountMinor: number;
    dueDay: number;
    nextDueDate: string;
    remainingInstallments: number | null;
  } | null;
}

export interface CompleteOnboardingResult {
  user: UserRecord;
  account: OnboardingAccount;
  recurringBill: OnboardingRecurringBill | null;
}

export interface OnboardingRepository {
  completeOnboarding(
    input: CompleteOnboardingInput,
  ): Promise<CompleteOnboardingResult>;
}
