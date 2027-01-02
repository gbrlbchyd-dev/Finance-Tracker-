import type {
  AuthenticatedUser,
  SecurityEventType,
} from "@finance-tracker/shared";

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
  sessionPublicId?: string;
  expiresAt: string;
  authTime?: string;
  user: UserRecord;
}

export interface UserSessionRecord {
  idHash: string;
  publicId: string;
  userAgent: string | null;
  ipHint: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  authTime: string;
}

export interface SecurityEventRecord {
  id: string;
  eventType: SecurityEventType;
  ipHint: string | null;
  userAgent: string | null;
  createdAt: string;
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
    userAgent?: string | null;
    ipHint?: string | null;
    authTime?: Date;
  }): Promise<void>;
  findSessionWithUser(idHash: string): Promise<SessionWithUser | null>;
  deleteSession(idHash: string): Promise<void>;
  pruneExpiredSessions?: (now: Date) => Promise<void>;
  touchSession?: (idHash: string, now: Date) => Promise<void>;
  updateSessionAuthTime?: (idHash: string, authTime: Date) => Promise<void>;
  listUserSessions?: (userId: string) => Promise<UserSessionRecord[]>;
  deleteUserSessionByPublicId?: (
    userId: string,
    publicId: string,
  ) => Promise<boolean>;
  deleteAllUserSessions?: (userId: string) => Promise<number>;
  setPendingTotpSecret(userId: string, encryptedSecret: string): Promise<void>;
  enableTotpWithRecoveryCodes(
    userId: string,
    codeHashes: string[],
  ): Promise<void>;
  replaceRecoveryCodes?: (userId: string, codeHashes: string[]) => Promise<void>;
  countUnusedRecoveryCodes?: (userId: string) => Promise<number>;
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
  deleteOtherSessions?: (
    userId: string,
    keepSessionIdHash: string,
  ) => Promise<number | void>;
  deleteUser?: (userId: string) => Promise<boolean>;
  createPasswordResetToken?: (input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }) => Promise<void>;
  resetPasswordWithToken?: (input: {
    tokenHash: string;
    newPasswordHash: string;
    now: Date;
  }) => Promise<{ userId: string } | null>;
  recordSecurityEvent?: (input: {
    userId: string;
    eventType: SecurityEventType;
    ipHint: string | null;
    userAgent: string | null;
  }) => Promise<void>;
  listSecurityEvents?: (
    userId: string,
    limit: number,
  ) => Promise<SecurityEventRecord[]>;
}

export function toAuthenticatedUser(
  record: UserRecord,
  extras: {
    unusedRecoveryCodesCount?: number;
    recentAuthAt?: string;
  } = {},
): AuthenticatedUser {
  return {
    id: record.id,
    email: record.email,
    defaultCurrency: record.defaultCurrency,
    payCycleNextDate: record.payCycleNextDate,
    totpEnabled: record.totpEnabled,
    hasPassword: record.passwordHash !== null,
    ...(extras.unusedRecoveryCodesCount !== undefined
      ? { unusedRecoveryCodesCount: extras.unusedRecoveryCodesCount }
      : {}),
    ...(extras.recentAuthAt !== undefined
      ? { recentAuthAt: extras.recentAuthAt }
      : {}),
    onboardingCompletedAt: record.onboardingCompletedAt,
    createdAt: record.createdAt,
  };
}
