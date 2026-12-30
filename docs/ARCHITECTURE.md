# Architecture

Paymargin (Finance Tracker) is a single-origin TypeScript monorepo serving both the React SPA and the Hono REST API from one Node.js 22 service on Render, backed by Supabase PostgreSQL.

## Workspace Layout
- `packages/shared`: Pure ISO 4217 integer minor-unit math, ISO 8601 date utilities, and Zod request/response contracts shared by web and API.
- `apps/api`: Hono REST server (`src/app.ts`) using `pg` connection pooling, parameterized SQL, Argon2id password hashing, optional TOTP 2FA, and optional Google OAuth 2.0 (`sub` binding).
- `apps/web`: React 19 + Vite + Tailwind CSS v4 SPA using native History API routing (`src/lib/routing.ts`), custom accessible overlays/selects, and editorial warm-paper / neutral zinc styling.
- `supabase/migrations`: Ordered SQL migrations (`0001_init.sql` through `0005_reliability_and_integrity.sql`).

## Data & Isolation Guarantees
- **Tenant scoping:** Every query filters by authenticated `user_id` (plus composite tenant foreign keys such as `transactions_recurring_bill_tenant_fk`).
- **Minor-unit integers:** All monetary amounts are stored as `BIGINT` minor units (`PHP` 2 decimals, `JPY` 0 decimals) and validated via Zod safe-integer checks.
- **Snapshot consistency:** Multi-query reads (`listTransactions` summary/count/list and `getExportSnapshot`) execute inside `withReadSnapshot` (`BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`) so totals and rows reflect one point-in-time snapshot.
- **Concurrent write safety:**
  - `payRecurringBill` locks the bill row (`FOR UPDATE`), verifies optional `expectedNextDueDate` (`409 BILL_SCHEDULE_CHANGED`), and links the generated payment transaction via `transactions.recurring_bill_id`.
  - Retry-prone `POST` routes (`POST /api/transactions`, `POST /api/transactions/transfer`, `POST /api/recurring-bills/:id/pay`) support the `Idempotency-Key` header backed by `public.idempotency_keys` (`409 IDEMPOTENCY_KEY_REUSED` on hash mismatch).
- **Backup restore:** `POST /api/export/import` enforces a 2 MB limit before JSON parsing, runs `preview` or `commit` in one transaction with UUID remapping, and validates paired transfer legs atomically so orphan legs are never inserted.
- **Shared SQL fragments:** `apps/api/src/db/sql-fragments.ts` centralizes raw row types, SELECT clauses, mappers, `isPgUniqueViolation`, and `escapeSqlLikePattern`.
