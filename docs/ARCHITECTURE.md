# Architecture

Paymargin (Finance Tracker) is a single-origin TypeScript monorepo serving both the React SPA and the Hono REST API from one Node.js 22 service on Render, backed by Supabase PostgreSQL.

## Workspace Layout
- `packages/shared`: Pure ISO 4217 integer minor-unit math, ISO 8601 date utilities, and Zod request/response contracts shared by web and API.
- `apps/api`: Hono REST server (`src/app.ts`) using `pg` connection pooling, parameterized SQL, Argon2id password hashing, optional TOTP 2FA, and optional Google OAuth 2.0 (`sub` binding).
- `apps/web`: React 19 + Vite + Tailwind CSS v4 SPA using native History API routing (`src/lib/routing.ts`), custom accessible overlays/selects, and editorial warm-paper / neutral zinc styling.
- `supabase/migrations`: Ordered SQL migrations (`0001_init.sql` through `0007_security_events.sql`).

## Data & Isolation Guarantees
- **Tenant scoping:** Every query filters by authenticated `user_id` (plus composite tenant foreign keys such as `transactions_recurring_bill_tenant_fk`).
- **Minor-unit integers:** All monetary amounts are stored as `BIGINT` minor units (`PHP` 2 decimals, `JPY` 0 decimals) and validated via Zod safe-integer checks.
- **Snapshot consistency:** Multi-query reads (`listTransactions` summary/count/list and `getExportSnapshot`) execute inside `withReadSnapshot` (`BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`) so totals and rows reflect one point-in-time snapshot.
- **Concurrent write safety:**
  - `payRecurringBill` locks the bill row (`FOR UPDATE`), verifies optional `expectedNextDueDate` (`409 BILL_SCHEDULE_CHANGED`), and links the generated payment transaction via `transactions.recurring_bill_id`.
  - Retry-prone `POST` routes (`POST /api/transactions`, `POST /api/transactions/transfer`, `POST /api/recurring-bills/:id/pay`) support the `Idempotency-Key` header backed by `public.idempotency_keys` (`409 IDEMPOTENCY_KEY_REUSED` on hash mismatch).
- **Backup restore:** `POST /api/export/import` enforces a 2 MB limit before JSON parsing, runs `preview` or `commit` in one transaction with UUID remapping, and validates paired transfer legs atomically so orphan legs are never inserted.
- **Shared SQL fragments:** `apps/api/src/db/sql-fragments.ts` centralizes raw row types, SELECT clauses, mappers, `isPgUniqueViolation`, and `escapeSqlLikePattern`.

## Security, Recovery & Session Controls
- **API caching & CSP:** Every `/api/*` response returns `Cache-Control: no-store` and `Pragma: no-cache`; Web CSP includes `object-src 'none'` and keeps scripts strictly `'self'`.
- **Google OAuth minimization:** Requests `openid email` only (no unused `profile` scope) and supports `?intent=reauth_delete` to refresh `sessions.auth_time` before Google-only account deletion.
- **Password recovery (Resend):** `POST /api/auth/forgot-password` is strictly anti-enumerating (`200 { ok: true }` across unknown, password, and Google-only accounts), stores SHA-256 hashes of 32-byte tokens in `public.password_reset_tokens` (30-min TTL), and emails links using URL fragments (`#token=...`). `POST /api/auth/reset-password` atomically consumes the token, deletes **all** rows in `sessions`, clears session cookies, and leaves `totp_enabled` / `recovery_codes` intact.
- **Sessions & step-up:** `sessions` carries an opaque `public_id`, `last_seen_at`, masked `ip_hint` (`/24` IPv4 or `/48` IPv6), sanitized `user_agent`, and `auth_time`. Changing passwords rotates the current session token and revokes all others; enabling/disabling 2FA revokes other sessions; `POST /api/auth/2fa/setup` and `POST /api/auth/2fa/recovery-codes/regenerate` require password confirmation when `hasPassword` is true.
- **Security activity log:** `public.security_events` records allowlisted account events (retained 90 days / 100 latest per user) with masked IP hints and device labels, cascading immediately on account deletion.
