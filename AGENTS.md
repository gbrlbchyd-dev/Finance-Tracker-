# Paymargin (Finance Tracker) — Agent Brief

Personal finance tracker built around the **Safe-to-Spend** calculation:
`Safe-to-Spend = Total Liquid Balance - Upcoming Bills & Installments Due Before Next Payday`.

## Monorepo Layout
- `apps/web`: React 19 + Vite + TypeScript + Tailwind CSS v4 (strictly client-side)
- `apps/api`: Node.js 22 + Hono + TypeScript + Zod + PostgreSQL (`pg`)
- `packages/shared`: Shared Zod schemas, ISO 4217/8601 helpers, minor-unit math
- `supabase/migrations`: Ordered transactional SQL migrations (`0001`..`0005`)
- `scripts/check-hygiene.mjs`: Zero-dependency static security and hygiene gate

## Verify Commands
Run in CI (`.github/workflows/ci.yml`) or online environments:
- `pnpm lint` — runs `node scripts/check-hygiene.mjs`
- `pnpm typecheck` — builds `@finance-tracker/shared` and typechecks all workspaces
- `pnpm test` — builds `@finance-tracker/shared` and runs Vitest across workspaces
- `pnpm build` — builds `shared`, `api`, and `web`
- `pnpm db:migrate` — applies SQL migrations via `apps/api/dist/db/migrate.js`

## Offline VM Workflow
- Never scan `node_modules/` or `dist/`.
- When `registry.npmjs.org` is unreachable, do **not** run `pnpm install`, `pnpm typecheck`, `pnpm test`, or `pnpm build`.
- Run `node scripts/check-hygiene.mjs` and static syntax checks locally, keep `pnpm-lock.yaml` untouched (zero new deps), and rely on GitHub Actions CI on PR branches.

## Core Invariants
- **Money (ISO 4217):** Integer minor units (`BIGINT`) only; never use floating-point math for balances, totals, or comparisons.
- **Dates (ISO 8601):** Calendar dates as `YYYY-MM-DD`; timestamps as UTC `TIMESTAMPTZ`.
- **Database Integrity:** Parameterized SQL only (`$1, $2, ...`). Scope every query by authenticated `user_id`. Use `withReadSnapshot` (`REPEATABLE READ READ ONLY`) for consistent multi-query reads, `FOR UPDATE` on bill payment/schedule mutations, composite tenant FKs, and `idempotency_keys` for retry-safe `POST` writes.
- **Security:** Validate request/response boundaries with Zod. Keep `DATABASE_URL`, `service_role`, and OAuth secrets strictly on the server (`apps/api` / Render); never expose secrets via `VITE_`. Keep CSP free of `'unsafe-inline'` scripts and keep logs free of passwords, tokens, cookies, emails, or raw notes.
- **UI & Brand:** Preserve `PaymarginLogo` (`brand-mark.tsx`) and `footers.tsx` untouched unless explicitly requested. Honor warm-paper light / neutral zinc dark tokens, `IBM Plex Sans` + `IBM Plex Mono` (`tabular-nums`), `44x44px` minimum mobile touch targets, WCAG 2.2 AA contrast, and `prefers-reduced-motion`.

## Read Before You Touch
- DB pool & timeouts: `apps/api/src/db/pool.ts`
- Shared SQL fragments & snapshot helper: `apps/api/src/db/sql-fragments.ts`
- Idempotency & circuit breaker: `apps/api/src/lib/idempotency.ts`, `apps/api/src/lib/circuit-breaker.ts`
- Health split (`/live` vs deep DB check): `apps/api/src/routes/health.ts`, `render.yaml`
- Account lifecycle & backup restore: `apps/api/src/routes/me.ts`, `apps/api/src/routes/export.ts`
- Client API, History routing, ledger utils: `apps/web/src/lib/api.ts`, `apps/web/src/lib/routing.ts`, `apps/web/src/lib/transactions-ledger.ts`
- Motion tokens & rules: `apps/web/src/styles/globals.css`, `apps/web/src/lib/motion.ts`
- Reliability & architecture notes: `docs/ARCHITECTURE.md`, `docs/RELIABILITY.md`
