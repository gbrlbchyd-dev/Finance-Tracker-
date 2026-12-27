import type { AuthenticatedUser } from "@finance-tracker/shared";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  defaultCurrency: string;
  payCycleNextDate: string | null;
  onboardingCompletedAt: string | null;
  totpSecretEncrypted: string | null;
  totpEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecoveryCodeRecord {
  id: string;
  codeHash: string;
}

export interface SessionWithUser {
  sessionIdHash: string;
  expiresAt: string;
  user: UserRecord;
}

export interface AuthRepository {
  createUser(input: {
    email: string;
    passwordHash: string;
  }): Promise<UserRecord>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(userId: string): Promise<UserRecord | null>;
  createSession(input: {
    idHash: string;
    userId: string;
    expiresAt: Date;
  }): Promise<void>;
  findSessionWithUser(idHash: string): Promise<SessionWithUser | null>;
  deleteSession(idHash: string): Promise<void>;
  setPendingTotpSecret(userId: string, encryptedSecret: string): Promise<void>;
  enableTotpWithRecoveryCodes(
    userId: string,
    codeHashes: string[],
  ): Promise<void>;
  listUnusedRecoveryCodes(userId: string): Promise<RecoveryCodeRecord[]>;
  markRecoveryCodeUsed(userId: string, codeId: string): Promise<boolean>;
  disableTotp(userId: string): Promise<void>;
  updateUserProfile(input: {
    userId: string;
    defaultCurrency?: string;
    payCycleNextDate?: string | null;
  }): Promise<UserRecord | null>;
}

export function toAuthenticatedUser(record: UserRecord): AuthenticatedUser {
  return {
    id: record.id,
    email: record.email,
    defaultCurrency: record.defaultCurrency,
    payCycleNextDate: record.payCycleNextDate,
    totpEnabled: record.totpEnabled,
    onboardingCompletedAt: record.onboardingCompletedAt,
    createdAt: record.createdAt,
  };
}
