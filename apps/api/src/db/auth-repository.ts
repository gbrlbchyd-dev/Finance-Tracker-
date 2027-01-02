import type { SecurityEventType } from "@finance-tracker/shared";
import { AppError } from "../lib/errors.js";
import type { DatabasePool } from "./pool.js";
import {
  USER_SELECT_COLUMNS,
  mapUserRow,
  type RawUserRow,
} from "./sql-fragments.js";
import type {
  AuthRepository,
  RecoveryCodeRecord,
  SecurityEventRecord,
  SessionWithUser,
  UserRecord,
  UserSessionRecord,
} from "../lib/auth-types.js";

const SECURITY_EVENT_RETENTION_DAYS = 90;
const SECURITY_EVENT_MAX_PER_USER = 100;

interface RawSessionUserRow extends RawUserRow {
  session_id: string;
  session_public_id: string;
  session_expires_at: Date;
  session_auth_time: Date;
}

interface RawUserSessionRow {
  id: string;
  public_id: string;
  user_agent: string | null;
  ip_hint: string | null;
  created_at: Date;
  last_seen_at: Date;
  expires_at: Date;
  auth_time: Date;
}

interface RawSecurityEventRow {
  id: string;
  event_type: SecurityEventType;
  ip_hint: string | null;
  user_agent: string | null;
  created_at: Date;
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

    async createSession({
      idHash,
      userId,
      expiresAt,
      userAgent = null,
      ipHint = null,
      authTime,
    }): Promise<void> {
      const authTimeIso = (authTime ?? new Date()).toISOString();
      await pool.query(
        `
        INSERT INTO sessions (id, user_id, expires_at, user_agent, ip_hint, auth_time, last_seen_at)
        VALUES ($1, $2, $3, $4, $5, $6, $6)
        `,
        [idHash, userId, expiresAt.toISOString(), userAgent, ipHint, authTimeIso],
      );
    },

    async findSessionWithUser(idHash): Promise<SessionWithUser | null> {
      const result = await pool.query<RawSessionUserRow>(
        `
        SELECT
          s.id AS session_id,
          s.public_id AS session_public_id,
          s.expires_at AS session_expires_at,
          s.auth_time AS session_auth_time,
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
        sessionPublicId: row.session_public_id,
        expiresAt: row.session_expires_at.toISOString(),
        authTime: row.session_auth_time.toISOString(),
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

    async touchSession(idHash, now): Promise<void> {
      await pool.query(
        `
        UPDATE sessions
        SET last_seen_at = $2::timestamptz
        WHERE id = $1
          AND last_seen_at < ($2::timestamptz - INTERVAL '5 minutes')
        `,
        [idHash, now.toISOString()],
      );
    },

    async updateSessionAuthTime(idHash, authTime): Promise<void> {
      await pool.query(
        `
        UPDATE sessions
        SET auth_time = $2::timestamptz, last_seen_at = $2::timestamptz
        WHERE id = $1
        `,
        [idHash, authTime.toISOString()],
      );
    },

    async listUserSessions(userId): Promise<UserSessionRecord[]> {
      const result = await pool.query<RawUserSessionRow>(
        `
        SELECT id, public_id, user_agent, ip_hint, created_at, last_seen_at, expires_at, auth_time
        FROM sessions
        WHERE user_id = $1 AND expires_at > NOW()
        ORDER BY last_seen_at DESC, created_at DESC
        `,
        [userId],
      );
      return result.rows.map((row) => ({
        idHash: row.id,
        publicId: row.public_id,
        userAgent: row.user_agent,
        ipHint: row.ip_hint,
        createdAt: row.created_at.toISOString(),
        lastSeenAt: row.last_seen_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        authTime: row.auth_time.toISOString(),
      }));
    },

    async deleteUserSessionByPublicId(userId, publicId): Promise<boolean> {
      const result = await pool.query(
        `
        DELETE FROM sessions
        WHERE user_id = $1 AND public_id = $2
        `,
        [userId, publicId],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async deleteAllUserSessions(userId): Promise<number> {
      const result = await pool.query(
        "DELETE FROM sessions WHERE user_id = $1",
        [userId],
      );
      return result.rowCount ?? 0;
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

    async replaceRecoveryCodes(userId, codeHashes): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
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

    async countUnusedRecoveryCodes(userId): Promise<number> {
      const result = await pool.query<{ count: string }>(
        `
        SELECT COUNT(*)::text AS count
        FROM recovery_codes
        WHERE user_id = $1 AND used_at IS NULL
        `,
        [userId],
      );
      return Number(result.rows[0]?.count ?? "0");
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

    async updatePasswordHash(userId, passwordHash): Promise<void> {
      await pool.query(
        `
        UPDATE users
        SET password_hash = $2
        WHERE id = $1
        `,
        [userId, passwordHash],
      );
    },

    async deleteOtherSessions(userId, keepSessionIdHash): Promise<number> {
      const result = await pool.query(
        `
        DELETE FROM sessions
        WHERE user_id = $1 AND id <> $2
        `,
        [userId, keepSessionIdHash],
      );
      return result.rowCount ?? 0;
    },

    async deleteUser(userId): Promise<boolean> {
      const result = await pool.query(
        "DELETE FROM users WHERE id = $1",
        [userId],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async createPasswordResetToken({ userId, tokenHash, expiresAt }): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `
          DELETE FROM password_reset_tokens
          WHERE expires_at <= NOW()
          `,
        );
        await client.query(
          `
          UPDATE password_reset_tokens
          SET used_at = NOW()
          WHERE user_id = $1 AND used_at IS NULL
          `,
          [userId],
        );
        await client.query(
          `
          INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
          VALUES ($1, $2, $3::timestamptz)
          `,
          [userId, tokenHash, expiresAt.toISOString()],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async resetPasswordWithToken({
      tokenHash,
      newPasswordHash,
      now,
    }): Promise<{ userId: string } | null> {
      const nowIso = now.toISOString();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const tokenRes = await client.query<{ id: string; user_id: string }>(
          `
          UPDATE password_reset_tokens
          SET used_at = $2::timestamptz
          WHERE token_hash = $1
            AND used_at IS NULL
            AND expires_at > $2::timestamptz
          RETURNING id, user_id
          `,
          [tokenHash, nowIso],
        );
        const claimed = tokenRes.rows[0];
        if (!claimed) {
          await client.query("ROLLBACK");
          return null;
        }

        const userRes = await client.query<{
          id: string;
          password_hash: string | null;
        }>(
          `
          SELECT id, password_hash
          FROM users
          WHERE id = $1
          FOR UPDATE
          `,
          [claimed.user_id],
        );
        const userRow = userRes.rows[0];
        if (!userRow || userRow.password_hash === null) {
          await client.query("ROLLBACK");
          return null;
        }

        // Invalidate any other unused reset tokens for this user.
        await client.query(
          `
          UPDATE password_reset_tokens
          SET used_at = $2::timestamptz
          WHERE user_id = $1 AND used_at IS NULL
          `,
          [claimed.user_id, nowIso],
        );

        await client.query(
          `
          UPDATE users
          SET password_hash = $2
          WHERE id = $1
          `,
          [claimed.user_id, newPasswordHash],
        );

        // Revoke ALL active sessions across every device; TOTP 2FA stays intact.
        await client.query("DELETE FROM sessions WHERE user_id = $1", [
          claimed.user_id,
        ]);

        await client.query("COMMIT");
        return { userId: claimed.user_id };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async recordSecurityEvent({
      userId,
      eventType,
      ipHint,
      userAgent,
    }): Promise<void> {
      await pool.query(
        `
        INSERT INTO security_events (user_id, event_type, ip_hint, user_agent)
        VALUES ($1, $2, $3, $4)
        `,
        [userId, eventType, ipHint, userAgent],
      );
      await pool.query(
        `
        DELETE FROM security_events
        WHERE user_id = $1
          AND (
            created_at < NOW() - ($2::int * INTERVAL '1 day')
            OR id IN (
              SELECT id FROM security_events
              WHERE user_id = $1
              ORDER BY created_at DESC, id DESC
              OFFSET $3::int
            )
          )
        `,
        [userId, SECURITY_EVENT_RETENTION_DAYS, SECURITY_EVENT_MAX_PER_USER],
      );
    },

    async listSecurityEvents(userId, limit): Promise<SecurityEventRecord[]> {
      const clampedLimit = Math.max(1, Math.min(limit, 50));
      const result = await pool.query<RawSecurityEventRow>(
        `
        SELECT id, event_type, ip_hint, user_agent, created_at
        FROM security_events
        WHERE user_id = $1
        ORDER BY created_at DESC, id DESC
        LIMIT $2
        `,
        [userId, clampedLimit],
      );
      return result.rows.map((row) => ({
        id: row.id,
        eventType: row.event_type,
        ipHint: row.ip_hint,
        userAgent: row.user_agent,
        createdAt: row.created_at.toISOString(),
      }));
    },
  };
}
