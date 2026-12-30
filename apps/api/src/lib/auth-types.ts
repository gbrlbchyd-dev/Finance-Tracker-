import type { AuthenticatedUser } from "@finance-tracker/shared";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string | null;
  defaultCurrency: string;
  payCycleNextDate: string | null;
  onboardingCompletedAt: string | null;
  totpSecretEncrypted: string | null;
  totpEnabled: boolean;
  totpLastUsedStep: number | null;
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
    passwordHash: string | null;
  }): Promise<UserRecord>;
  findOrCreateGoogleUser(input: {
    providerUserId: string;
    email: string;
  }): Promise<{ user: UserRecord; isNew: boolean }>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(userId: string): Promise<UserRecord | null>;
  createSession(input: {
    idHash: string;
    userId: string;
    expiresAt: Date;
  }): Promise<void>;
  findSessionWithUser(idHash: string): Promise<SessionWithUser | null>;
  deleteSession(idHash: string): Promise<void>;
  pruneExpiredSessions?: (now: Date) => Promise<void>;
  setPendingTotpSecret(userId: string, encryptedSecret: string): Promise<void>;
  enableTotpWithRecoveryCodes(
    userId: string,
    codeHashes: string[],
  ): Promise<void>;
  consumeTotpStep(userId: string, step: number): Promise<boolean>;
  listUnusedRecoveryCodes(userId: string): Promise<RecoveryCodeRecord[]>;
  markRecoveryCodeUsed(userId: string, codeId: string): Promise<boolean>;
  disableTotp(userId: string): Promise<void>;
  updateUserProfile(input: {
    userId: string;
    defaultCurrency?: string;
    payCycleNextDate?: string | null;
  }): Promise<UserRecord | null>;
  updatePasswordHash?: (userId: string, passwordHash: string) => Promise<void>;
  deleteOtherSessions?: (userId: string, keepSessionIdHash: string) => Promise<void>;
  deleteUser?: (userId: string) => Promise<boolean>;
}

export function toAuthenticatedUser(record: UserRecord): AuthenticatedUser {
  return {
    id: record.id,
    email: record.email,
    defaultCurrency: record.defaultCurrency,
    payCycleNextDate: record.payCycleNextDate,
    totpEnabled: record.totpEnabled,
    hasPassword: record.passwordHash !== null,
    onboardingCompletedAt: record.onboardingCompletedAt,
    createdAt: record.createdAt,
  };
}
