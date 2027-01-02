import type { AuthRepository, UserRecord } from "./auth-types.js";
import { constantTimeEqual, decryptSecret } from "./crypto.js";
import { AppError } from "./errors.js";
import { hashRecoveryCode, matchTotpStep } from "./totp.js";

async function consumeMatchingRecoveryCode(
  authRepo: AuthRepository,
  userId: string,
  rawCode: string,
  key: Buffer,
): Promise<boolean> {
  const candidateHash = hashRecoveryCode(rawCode, key);
  const unusedCodes = await authRepo.listUnusedRecoveryCodes(userId);

  let matchedId: string | null = null;
  for (const record of unusedCodes) {
    if (constantTimeEqual(record.codeHash, candidateHash)) {
      matchedId = record.id;
    }
  }

  if (!matchedId) {
    return false;
  }

  return authRepo.markRecoveryCodeUsed(userId, matchedId);
}

export async function verifySecondFactorCode(options: {
  authRepo: AuthRepository;
  user: UserRecord;
  totpCode?: string;
  recoveryCode?: string;
  encryptionKey: Buffer;
  nowMs: number;
}): Promise<boolean> {
  if (!options.user.totpSecretEncrypted) {
    return false;
  }

  if (options.totpCode) {
    const secret = decryptSecret(
      options.user.totpSecretEncrypted,
      options.encryptionKey,
    );
    const matchedStep = matchTotpStep(secret, options.totpCode, {
      nowMs: options.nowMs,
    });
    if (matchedStep === null) {
      return false;
    }
    return options.authRepo.consumeTotpStep(options.user.id, matchedStep);
  }

  if (options.recoveryCode) {
    return consumeMatchingRecoveryCode(
      options.authRepo,
      options.user.id,
      options.recoveryCode,
      options.encryptionKey,
    );
  }

  return false;
}

/**
 * Verifies a 6-digit TOTP code or single-use recovery code when 2FA is enabled
 * on the user account, throwing typed AppError on missing or invalid codes.
 */
export async function verifyMfaIfEnabled(options: {
  authRepo: AuthRepository;
  user: UserRecord;
  totpCode?: string;
  recoveryCode?: string;
  encryptionKey: Buffer;
  nowMs: number;
  onFailure?: () => Promise<void> | void;
}): Promise<void> {
  if (!options.user.totpEnabled || !options.user.totpSecretEncrypted) {
    return;
  }
  if (!options.totpCode && !options.recoveryCode) {
    throw new AppError({
      statusCode: 400,
      code: "MFA_REQUIRED",
      message: "Enter a 6-digit authenticator code or recovery code to confirm.",
    });
  }

  const ok = await verifySecondFactorCode({
    authRepo: options.authRepo,
    user: options.user,
    totpCode: options.totpCode,
    recoveryCode: options.recoveryCode,
    encryptionKey: options.encryptionKey,
    nowMs: options.nowMs,
  });

  if (!ok) {
    await options.onFailure?.();
    throw new AppError({
      statusCode: 401,
      code: "INVALID_MFA_CODE",
      message:
        "That verification code wasn't right. Check your authenticator app or use a recovery code.",
    });
  }
}
