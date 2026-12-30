import { AppError } from "../lib/errors.js";
import type { DatabasePool } from "./pool.js";
import type {
  AuthRepository,
  RecoveryCodeRecord,
  SessionWithUser,
  UserRecord,
} from "../lib/auth-types.js";

interface RawUserRow {
  id: string;
  email: string;
  password_hash: string | null;
  default_currency: string;
  pay_cycle_next_date: string | null;
  onboarding_completed_at: Date | null;
  totp_secret_encrypted: string | null;
  totp_enabled: boolean;
  totp_last_used_step: string | number | null;
  created_at: Date;
  updated_at: Date;
}

interface RawSessionUserRow extends RawUserRow {
  session_id: string;
  session_expires_at: Date;
}

const USER_SELECT_COLUMNS = `
  id,
  email,
  password_hash,
  default_currency,
  TO_CHAR(pay_cycle_next_date, 'YYYY-MM-DD') AS pay_cycle_next_date,
  onboarding_completed_at,
  totp_secret_encrypted,
  totp_enabled,
  totp_last_used_step,
  created_at,
  updated_at
`;

function mapUserRow(row: RawUserRow): UserRecord {
  const step =
    row.totp_last_used_step === null || row.totp_last_used_step === undefined
      ? null
      : Number(row.totp_last_used_step);
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    defaultCurrency: row.default_currency.trim().toUpperCase(),
    payCycleNextDate: row.pay_cycle_next_date,
    onboardingCompletedAt: row.onboarding_completed_at
      ? row.onboarding_completed_at.toISOString()
      : null,
    totpSecretEncrypted: row.totp_secret_encrypted,
    totpEnabled: row.totp_enabled,
    totpLastUsedStep: Number.isSafeInteger(step) ? step : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function createPgAuthRepository(pool: DatabasePool): AuthRepository {
  return {
    async createUser({ email, passwordHash }): Promise<UserRecord> {
      const result = await pool.query<RawUserRow>(
        `
        INSERT INTO users (email, password_hash)
        VALUES ($1, $2)
        RETURNING ${USER_SELECT_COLUMNS}
        `,
        [email, passwordHash],
      );
      const row = result.rows[0];
      if (!row) {
        throw new Error("Failed to insert user record");
      }
      return mapUserRow(row);
    },

    async findOrCreateGoogleUser({
      providerUserId,
      email,
    }): Promise<{ user: UserRecord; isNew: boolean }> {
      const normalizedEmail = email.trim().toLowerCase();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const existingLink = await client.query<RawUserRow>(
          `
          SELECT
            u.id,
            u.email,
            u.password_hash,
            u.default_currency,
            TO_CHAR(u.pay_cycle_next_date, 'YYYY-MM-DD') AS pay_cycle_next_date,
            u.onboarding_completed_at,
            u.totp_secret_encrypted,
            u.totp_enabled,
            u.totp_last_used_step,
            u.created_at,
            u.updated_at
          FROM oauth_identities oi
          INNER JOIN users u ON u.id = oi.user_id
          WHERE oi.provider = 'google' AND oi.provider_user_id = $1
          LIMIT 1
          `,
          [providerUserId],
        );
        const linkedRow = existingLink.rows[0];
        if (linkedRow) {
          await client.query("COMMIT");
          return { user: mapUserRow(linkedRow), isNew: false };
        }

        const existingUser = await client.query<RawUserRow>(
          `
          SELECT ${USER_SELECT_COLUMNS}
          FROM users
          WHERE lower(email) = lower($1)
          LIMIT 1
          FOR UPDATE
          `,
          [normalizedEmail],
        );
        const emailRow = existingUser.rows[0];
        if (emailRow) {
          const existingProviderLink = await client.query<{
            provider_user_id: string;
          }>(
            `
            SELECT provider_user_id
            FROM oauth_identities
            WHERE user_id = $1 AND provider = 'google'
            LIMIT 1
            `,
            [emailRow.id],
          );
          const linkedSub = existingProviderLink.rows[0]?.provider_user_id;
          if (linkedSub && linkedSub !== providerUserId) {
            throw new AppError({
              statusCode: 409,
              code: "OAUTH_IDENTITY_CONFLICT",
              message:
                "This email is already linked to a different Google account.",
            });
          }
          if (!linkedSub && emailRow.password_hash !== null) {
            throw new AppError({
              statusCode: 409,
              code: "OAUTH_EMAIL_EXISTS",
              message:
                "An account with this email already uses a password. Please sign in with your password instead.",
            });
          }
          if (!linkedSub) {
            await client.query(
              `
              INSERT INTO oauth_identities (user_id, provider, provider_user_id, email)
              VALUES ($1, 'google', $2, $3)
              `,
              [emailRow.id, providerUserId, normalizedEmail],
            );
          }
          await client.query("COMMIT");
          return { user: mapUserRow(emailRow), isNew: false };
        }

        const insertedUser = await client.query<RawUserRow>(
          `
          INSERT INTO users (email, password_hash)
          VALUES ($1, NULL)
          RETURNING ${USER_SELECT_COLUMNS}
          `,
          [normalizedEmail],
        );
        const newRow = insertedUser.rows[0];
        if (!newRow) {
          throw new Error("Failed to insert Google user record");
        }
        await client.query(
          `
          INSERT INTO oauth_identities (user_id, provider, provider_user_id, email)
          VALUES ($1, 'google', $2, $3)
          `,
          [newRow.id, providerUserId, normalizedEmail],
        );

        await client.query("COMMIT");
        return { user: mapUserRow(newRow), isNew: true };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async findUserByEmail(email): Promise<UserRecord | null> {
      const result = await pool.query<RawUserRow>(
        `
        SELECT ${USER_SELECT_COLUMNS}
        FROM users
        WHERE lower(email) = lower($1)
        LIMIT 1
        `,
        [email],
      );
      const row = result.rows[0];
      return row ? mapUserRow(row) : null;
    },

    async findUserById(userId): Promise<UserRecord | null> {
      const result = await pool.query<RawUserRow>(
        `
        SELECT ${USER_SELECT_COLUMNS}
        FROM users
        WHERE id = $1
        LIMIT 1
        `,
        [userId],
      );
      const row = result.rows[0];
      return row ? mapUserRow(row) : null;
    },

    async createSession({ idHash, userId, expiresAt }): Promise<void> {
      await pool.query(
        `
        INSERT INTO sessions (id, user_id, expires_at)
        VALUES ($1, $2, $3)
        `,
        [idHash, userId, expiresAt.toISOString()],
      );
    },

    async findSessionWithUser(idHash): Promise<SessionWithUser | null> {
      const result = await pool.query<RawSessionUserRow>(
        `
        SELECT
          s.id AS session_id,
          s.expires_at AS session_expires_at,
          u.id,
          u.email,
          u.password_hash,
          u.default_currency,
          TO_CHAR(u.pay_cycle_next_date, 'YYYY-MM-DD') AS pay_cycle_next_date,
          u.onboarding_completed_at,
          u.totp_secret_encrypted,
          u.totp_enabled,
          u.totp_last_used_step,
          u.created_at,
          u.updated_at
        FROM sessions s
        INNER JOIN users u ON u.id = s.user_id
        WHERE s.id = $1
        LIMIT 1
        `,
        [idHash],
      );
      const row = result.rows[0];
      if (!row) {
        return null;
      }
      return {
        sessionIdHash: row.session_id,
        expiresAt: row.session_expires_at.toISOString(),
        user: mapUserRow(row),
      };
    },

    async deleteSession(idHash): Promise<void> {
      await pool.query("DELETE FROM sessions WHERE id = $1", [idHash]);
    },

    async pruneExpiredSessions(now): Promise<void> {
      await pool.query("DELETE FROM sessions WHERE expires_at <= $1", [
        now.toISOString(),
      ]);
    },

    async setPendingTotpSecret(userId, encryptedSecret): Promise<void> {
      await pool.query(
        `
        UPDATE users
        SET totp_secret_encrypted = $2, totp_enabled = FALSE, totp_last_used_step = NULL
        WHERE id = $1
        `,
        [userId, encryptedSecret],
      );
    },

    async enableTotpWithRecoveryCodes(userId, codeHashes): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `
          UPDATE users
          SET totp_enabled = TRUE
          WHERE id = $1 AND totp_secret_encrypted IS NOT NULL
          `,
          [userId],
        );
        await client.query("DELETE FROM recovery_codes WHERE user_id = $1", [
          userId,
        ]);
        for (const codeHash of codeHashes) {
          await client.query(
            `
            INSERT INTO recovery_codes (user_id, code_hash)
            VALUES ($1, $2)
            `,
            [userId, codeHash],
          );
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async consumeTotpStep(userId, step): Promise<boolean> {
      const result = await pool.query(
        `
        UPDATE users
        SET totp_last_used_step = $2::bigint
        WHERE id = $1
          AND (totp_last_used_step IS NULL OR totp_last_used_step < $2::bigint)
        `,
        [userId, String(step)],
      );
      return (result.rowCount ?? 0) === 1;
    },

    async listUnusedRecoveryCodes(userId): Promise<RecoveryCodeRecord[]> {
      const result = await pool.query<{ id: string; code_hash: string }>(
        `
        SELECT id, code_hash
        FROM recovery_codes
        WHERE user_id = $1 AND used_at IS NULL
        `,
        [userId],
      );
      return result.rows.map((row) => ({
        id: row.id,
        codeHash: row.code_hash,
      }));
    },

    async markRecoveryCodeUsed(userId, codeId): Promise<boolean> {
      const result = await pool.query(
        `
        UPDATE recovery_codes
        SET used_at = NOW()
        WHERE id = $1 AND user_id = $2 AND used_at IS NULL
        `,
        [codeId, userId],
      );
      return (result.rowCount ?? 0) === 1;
    },

    async disableTotp(userId): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `
          UPDATE users
          SET totp_enabled = FALSE, totp_secret_encrypted = NULL, totp_last_used_step = NULL
          WHERE id = $1
          `,
          [userId],
        );
        await client.query("DELETE FROM recovery_codes WHERE user_id = $1", [
          userId,
        ]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async updateUserProfile(input): Promise<UserRecord | null> {
      const sets: string[] = [];
      const params: unknown[] = [input.userId];

      if (input.defaultCurrency !== undefined) {
        params.push(input.defaultCurrency);
        sets.push(`default_currency = $${params.length}`);
      }
      if (input.payCycleNextDate !== undefined) {
        params.push(input.payCycleNextDate);
        sets.push(`pay_cycle_next_date = $${params.length}::date`);
      }

      if (sets.length === 0) {
        const current = await pool.query<RawUserRow>(
          `
          SELECT ${USER_SELECT_COLUMNS}
          FROM users
          WHERE id = $1
          LIMIT 1
          `,
          [input.userId],
        );
        const row = current.rows[0];
        return row ? mapUserRow(row) : null;
      }

      const result = await pool.query<RawUserRow>(
        `
        UPDATE users
        SET ${sets.join(", ")}
        WHERE id = $1
        RETURNING ${USER_SELECT_COLUMNS}
        `,
        params,
      );
      const row = result.rows[0];
      return row ? mapUserRow(row) : null;
    },
  };
}
