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
  password_hash: string;
  default_currency: string;
  pay_cycle_next_date: string | null;
  onboarding_completed_at: Date | null;
  totp_secret_encrypted: string | null;
  totp_enabled: boolean;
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
  created_at,
  updated_at
`;

function mapUserRow(row: RawUserRow): UserRecord {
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

    async setPendingTotpSecret(userId, encryptedSecret): Promise<void> {
      await pool.query(
        `
        UPDATE users
        SET totp_secret_encrypted = $2, totp_enabled = FALSE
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
          SET totp_enabled = FALSE, totp_secret_encrypted = NULL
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
