# Paymargin — Safe-to-Spend personal ledger

A multi-device personal finance tracker built around a single primary decision:

```text
Safe-to-Spend = Total Liquid Balance − Active Bills & Installments Due Before Next Payday
```

All calculations use integer minor units (`BIGINT` / `BigInt`) and ISO 8601 calendar strings (`YYYY-MM-DD`) so rounding errors and timezone drift never shift balances or due dates across payday boundaries.

---

## Architecture & Monorepo Layout

Managed with `pnpm@12.21.0` workspaces on Node.js `22`:

- **`packages/shared`** — Shared `BRAND` contract (**Paymargin**), TypeScript types, Zod request/response schemas, ISO 4217/8601 helpers, and pure minor-unit financial math (`parseToMinor`, `formatMinor`, `calculateSafeToSpend`, `calculateAccountBalance`, `calculateMonthlyCashflow`, `computeBudgetMetrics`).
- **`apps/api`** — Node.js 22 + Hono + TypeScript + Zod + `argon2` (`argon2id`) + zero-dependency RFC 6238 TOTP 2FA + PostgreSQL (`pg`).
- **`apps/web`** — React 19 + Vite + TypeScript + Tailwind CSS v4 + shadcn/ui foundation, mobile-first editorial UI with system/light/dark mode.
- **`supabase/migrations/0001_init.sql`** — Versioned PostgreSQL schema covering `users`, `sessions`, `recovery_codes`, `accounts`, `categories`, `transactions`, `recurring_bills`, and `budgets`.
- **`render.yaml`** — Render Blueprint deploying `finance-tracker-api` (single-origin Node Web Service, `plan: free`, `region: singapore`, `healthCheckPath: /api/health`) serving both `/api/*` and the built React SPA (`apps/web/dist`).

---

## UI/UX & Human-Centered Design

- **Visual identity (Sanzo Wada — Combination No. 199):** Warm-paper light mode (`#F6F5F1` canvas, `#FFFFFF` surface, `#E2DFD7` hairlines, `#8E8575` `3.3:1+` control borders, `#141413` ink) paired with authentic swatches from Sanzo Wada's *A Dictionary of Color Combinations* (1933–34), Combination No. 199: **Deep Lyons Blue** (`#1C4286`, `8.9–9.7:1` AAA), **Light Brownish Olive** (`#806E4B`, `4.5–4.9:1` AA), and **Ochre Red** (`#AB544D`, `4.7–5.1:1` AA), plus a neutral zinc dark mode (`#0E0E10` canvas, `#16161A` surface, `#6B6B76` `3.4:1` control borders, luminous companions `#7CA4F0`, `#D4BE8A`, `#E88B83`).
- **Original mark & icons:** First-party geometric inline SVG `<BrandMark />` + adaptive light/dark `/favicon.svg` + `/site.webmanifest`, paired with uniform `lucide-react` icons (`strokeWidth={1.75}`) mapped semantically by account and transaction type.
- **Typography:** `IBM Plex Sans` for UI/headings (`-0.02em` tracking) paired with `IBM Plex Mono` (`font-variant-numeric: tabular-nums`) on every amount, balance, percentage, date, and countdown.
- **Interaction & motion:**
  - *Hick's Law:* Four crisp primary tabs (`Overview`, `Transactions`, `Accounts`, `Security`) with progressive CSS Anchor Positioning sliding underline (falling back cleanly to a static border) and secondary bill actions tucked into native `<details>`.
  - *Fitts's Law:* Minimum `44×44px` touch targets and sticky bottom-reachable mobile actions (`Start free` / `Sign in`, `Add transaction`, `Pay bill`).
  - *Progressive & forgiving flows:* Interactive `PHP`/`USD`/`JPY` landing specimen sheet, skippable 3-step onboarding, optional deferred 2FA, inline two-step delete confirmations, honest empty states, and a wake-up rail for Render free-tier cold starts.
  - *Accessibility & motion:* Targets WCAG 2.2 AA text (`≥ 4.5:1`) and non-text control contrast (`≥ 3:1`), Forced Colors Mode (`forced-colors: active`) fallbacks, semantic HTML (including native `<progress>` budget bars), visible `1.5px` focus rings, `color-mix(in oklab, ...)` surface washes, compositor-only `View Transitions` / `@starting-style` / `view()` scroll reveals / `linear()` micro-springs, and full `prefers-reduced-motion` compliance.

---

## Security Model (OWASP Top 10 & ASVS Mindset)

- **Authentication & Sessions:** Passwords hashed with memory-hard `argon2id`. Opaque session tokens stored as SHA-256 digests in PostgreSQL and sent via `HttpOnly`, `Secure` (production `__Host-ft_session`), `SameSite=Lax` cookies. Dummy-hash login guard mitigates user-enumeration timing leaks.
- **Optional TOTP 2FA:** AES-256-GCM encrypted secrets, constant-time code checks, and 8 single-use HMAC-SHA256 recovery codes (never forced during initial sign-up).
- **Tenant Isolation & Injection Defense:** Every SQL query is strictly parameterized (`$1, $2, ...`) and scoped by authenticated `user_id`, reinforced by composite foreign keys `(id, user_id)` and RLS enabled with zero `anon`/`authenticated` policies so PostgREST cannot expose tables.
- **API & Browser Hardening:** Explicit CORS allowlist (`FRONTEND_ORIGIN`), Origin/Referer CSRF guard on state-changing requests, bounded in-memory rate limiting on auth/2FA endpoints, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy`, `Cross-Origin-Resource-Policy: same-site`, HSTS on HTTPS, and tight Content Security Policies (strict `script-src 'self'` on `apps/web`; `default-src 'none'` on `apps/api`).
- **Safe Data Exports:** JSON backups omit password hashes, TOTP secrets, and recovery codes (`Cache-Control: no-store`). CSV exports follow RFC 4180 and neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`) on untrusted text fields.
- **Secrets & Logging:** `DATABASE_URL` and `TOTP_ENCRYPTION_KEY` live exclusively in backend environment variables—never in `VITE_*`. Structured logs scrub secrets and Postgres connection strings.

---

## ISO Standards Alignment

- **ISO 4217:** 3-letter uppercase currency codes (`PHP`, `USD`, `JPY`, etc.) with exact decimal precision stored as integer minor units (`BIGINT`). Foreign-currency liquid balances are reported separately instead of silently mixed or converted.
- **ISO 8601:** Dates stored and transmitted as `YYYY-MM-DD`, months as `YYYY-MM`, and timestamps as UTC `TIMESTAMPTZ`.
- **ISO 9241-210 (HCD):** Mobile-first multi-wallet workflows, installment tracking, low cognitive load, plain-language microcopy, and recoverable errors.
- **ISO/IEC 25010:2023:** Shared typed Zod contracts, pure unit-tested minor-unit math, atomic Postgres transactions (`BEGIN ... COMMIT / ROLLBACK` for onboarding, paired transfers, and bill payments), and graceful error responses.
- **ISO/IEC 27001/27002:** Least privilege, audit timestamps (`created_at`, `updated_at` triggers), secret isolation, and user-triggered JSON/CSV backups.

---

## Supabase PostgreSQL Setup (Session Pooler, IPv4 `:5432`)

1. Create a Supabase project and open **Connect → Session pooler** (IPv4-compatible, port `5432`, user format `postgres.<project-ref>`).
2. Copy the Session pooler URI into `DATABASE_URL` (backend environment only).
3. Keep `DATABASE_SSL=true`. For strict CA verification, supply your Supabase root certificate in `DATABASE_CA_CERT` (otherwise `DATABASE_SSL_REJECT_UNAUTHORIZED=false` works with Supabase's pooler cert on Render free tier).
4. Apply the versioned SQL migration:
   ```bash
   pnpm db:migrate
   ```
   Migrations run inside a transaction and track applied files automatically in `schema_migrations`.

---

## Render Deployment (`render.yaml`)

1. Push to GitHub and deploy **`finance-tracker-api`** as a single Node.js Web Service (`plan: free`, `region: singapore`, `healthCheckPath: /api/health`).
2. Build Command: `pnpm install --frozen-lockfile && pnpm run build` (compiles `packages/shared`, `apps/api`, and `apps/web/dist`). Start Command: `node apps/api/dist/index.js`.
3. When `apps/web/dist/index.html` exists, Hono serves the React SPA and static assets directly on the same origin as `/api/*` with split CSP headers (`default-src 'none'` on `/api/*`, tight web CSP on HTML/assets), eliminating any Static Site rewrite proxy, CORS issues, or `*.onrender.com` cross-site cookie blocking.
4. Set environment variables on `finance-tracker-api`:
   - `DATABASE_URL` (Supabase Session pooler IPv4 `:5432`)
   - `TOTP_ENCRYPTION_KEY` (generated automatically via Blueprint `generateValue: true`)
   - `FRONTEND_ORIGIN` (set to your exact service URL `https://<your-api>.onrender.com`; Render's `RENDER_EXTERNAL_URL` is also automatically included in the exact-origin allowlist)
5. Note: Render free-tier web services sleep after inactivity; the frontend surfaces an honest wake-up indicator on slow initial loads.

### Troubleshooting Live Auth & Hosting

- **`API_PROXY_MISCONFIGURED` ("The app received a web page instead of API data"):** Ensure you are visiting the single-origin Node Web Service URL (not a legacy static site without a working proxy).
- **`ORIGIN_MISMATCH` (`403`):** Set `FRONTEND_ORIGIN` on `finance-tracker-api` to the exact browser origin `https://<your-service>.onrender.com` (no trailing slash).
- **`NETWORK_ERROR`:** Confirm `VITE_API_BASE_URL` was empty/unset during `pnpm run build` so requests stay same-origin (`/api/*`).

---

## Local Development & CI

```bash
cp .env.example .env          # Fill in DATABASE_URL, TOTP_ENCRYPTION_KEY, FRONTEND_ORIGIN
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev:api                  # Starts Hono API with watch mode
pnpm dev:web                  # Starts Vite dev server proxying /api/* to API
```

### Verification Commands

```bash
pnpm typecheck
pnpm test
pnpm build
```

### GitHub Actions Workflows

- **CI (`.github/workflows/ci.yml`):** Runs on every push to `main` and every pull request — installs with `pnpm install --frozen-lockfile`, runs `pnpm typecheck`, `pnpm test`, and `pnpm build`, plus a `postgres-integration` job (`postgres:15` service container) applying `0001_init.sql` + `0002_supabase_advisors.sql` via `pnpm db:migrate` and running `apps/api/src/__tests__/pg-integration.test.ts`.
- **Live Canary (`.github/workflows/live-canary.yml`):** Manual `workflow_dispatch` (and daily cron once `LIVE_WEB_URL` is configured) asserting JSON `GET /api/health` (`database.status == "connected"`), web security/CSP headers, and negative `POST /api/auth/login` (`401 INVALID_CREDENTIALS`).
- **Update pnpm Lockfile (`.github/workflows/update-lockfile.yml`):** Manual `workflow_dispatch` workflow taking a `branch` input to regenerate and commit `pnpm-lock.yaml` after dependency changes.

---

## Data Portability & Key Endpoints

- **Auth & 2FA:** `POST /api/auth/register`, `login`, `logout`, `2fa/setup`, `2fa/verify`, `2fa/disable`, `GET /api/me`
- **Onboarding:** `POST /api/onboarding/complete`
- **Ledger:** `/api/accounts`, `/api/categories`, `/api/transactions`, `POST /api/transactions/transfer`
- **Bills & Dashboard:** `/api/recurring-bills`, `POST /api/recurring-bills/:id/pay`, `GET /api/dashboard/summary`
- **Budgets & Export:** `/api/budgets`, `GET /api/export/json`, `GET /api/export/csv?dataset=transactions|accounts|recurring_bills|budgets`
- **Health:** `GET /api/health`