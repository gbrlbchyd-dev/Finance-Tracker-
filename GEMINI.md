# Finance Tracker — Engineering Guardrails

Production-grade, multi-device personal finance tracker centered on the **Safe-to-Spend** wedge:
`Safe-to-Spend = Total Liquid Balance − Upcoming Bills & Installments Due Before Next Payday`.

## Monorepo Boundaries
- `apps/web`: React 19 + Vite + TypeScript + Tailwind CSS v4 + shadcn/ui
- `apps/api`: Node.js 22 + Hono + TypeScript + Zod + PostgreSQL (`pg`)
- `packages/shared`: Shared TypeScript types, Zod schemas, ISO helpers, and pure minor-unit financial math
- `supabase/migrations`: Versioned SQL migrations applied transactionally

## Offline VM & CI Workflow
- Never scan `node_modules/` or `dist/`.
- In offline VM environments where `registry.npmjs.org` is unreachable, do not run `pnpm install`, `pnpm typecheck`, `pnpm test`, or `pnpm build`. Perform offline static/import verification and rely on GitHub Actions CI (`.github/workflows/ci.yml`) on PR branches to verify every slice.
- Work one vertical slice at a time with Conventional Commit messages.

## Financial & ISO Standards
- **ISO 4217:** 3-letter uppercase currency codes (`PHP`, `USD`, `JPY`, etc.) and integer minor-unit storage (`BIGINT`). Never use floating-point arithmetic for monetary balances or totals.
- **ISO 8601:** Calendar dates as `YYYY-MM-DD`; timestamps as UTC `TIMESTAMPTZ`.

## Security Baseline (OWASP Top 10 / ASVS)
- Strictly parameterized SQL queries only (`$1, $2, ...`); never interpolate user input into SQL.
- Scope **every** database query by the authenticated `user_id`. Never trust client-supplied `user_id` or computed balances.
- Validate request and response boundaries with Zod.
- Keep `DATABASE_URL` and any Supabase `service_role` keys strictly on the backend (`apps/api` / Render env vars)—never in `apps/web` or any `VITE_` variable.
- Keep logs structured and free of passwords, tokens, cookies, emails, or raw financial notes.
- Maintain strict CSP without `'unsafe-inline'` scripts (use external `/theme-init.js` for theme initialization).

## UI/UX & Modern Web Guardrails
- Editorial warm-paper light mode (`#F6F5F1` canvas, `#FFFFFF` surface, `#E2DFD7` hairlines, `#141413` ink, `#1D4ED8` cobalt accent) and true neutral zinc dark mode (`#0E0E10` canvas, `#16161A` surface, `#26262C` hairlines).
- Pair `IBM Plex Sans` (`-0.02em` headings) with `IBM Plex Mono` (`font-variant-numeric: tabular-nums`) on all amounts, balances, percentages, and dates.
- Use `<meta name="color-scheme" content="light dark">` + CSS `light-dark()` + `:has()` overrides, and `<meta name="text-scale" content="scale">` without fixing root `font-size`.
- Ensure WCAG 2.2 AA contrast (≥ 4.5:1), `44×44px` minimum mobile touch targets, `1.5px` visible focus rings, and PR #31 editorial motion tokens (`200ms` enter / `140ms` exit / `150ms` crisp / `220ms` data, `cubic-bezier(0.22, 1, 0.36, 1)` decelerating enter) honoring `prefers-reduced-motion`.
- Canonical cross-agent instructions live in `AGENTS.md`.
