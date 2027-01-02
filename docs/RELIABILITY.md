# Reliability & Operations

## Health Checks (Render)
- `GET /api/health/live` — Instance-local liveness probe (`200 OK`, no DB query). Configured as Render's `healthCheckPath` in `render.yaml` so transient Supabase hiccups do not trigger crash-restart loops.
- `GET /api/health` — Deep readiness probe running `SELECT 1` (`200` when connected, `503` when unreachable). Used by GitHub Actions `live-canary.yml` every 6 hours.

## Connection Pool & Timeouts (`apps/api/src/db/pool.ts`)
- `max: 5` connections per process (conservative for Supabase transaction/session poolers).
- `connectionTimeoutMillis: 10_000`, `query_timeout: 15_000`, `statement_timeout: 15_000`.
- `pool.on("error", ...)` listener logs idle-client disconnects instead of crashing the Node process.
- Client requests (`apps/web/src/lib/api.ts`) default to `20s` timeout and allow `75s` for Render free-tier cold starts on boot/auth endpoints, with jittered wake-up retries.

## Outbound Resilience
- `apps/api/src/lib/circuit-breaker.ts` wraps Google OAuth JWKS fetches, token exchanges, and Resend password-recovery email requests (`failureThreshold: 5`, `resetTimeoutMs: 30_000`, `10s` timeout) to fail fast during upstream outages.
- `apps/api/src/middleware/rate-limit.ts` uses `public.rate_limit_buckets` for durable dual-key (IP + hashed email) throttling on auth endpoints across Render restarts. `CF-Connecting-IP` is ignored unless `TRUST_PROXY_CF="true"`.
- `apps/api/src/middleware/request-logger.ts` accepts safe inbound `X-Request-Id` headers and aggregates bounded RED route counters (up to 64 normalized route templates) flushed every 5 minutes in production.

## CSV & Import Bounds
- CSV exports query only the requested table and cap at `50,000` rows, setting `X-Export-Truncated: true` when truncated.
- JSON backup imports reject payloads exceeding `2 MB` (`413 PAYLOAD_TOO_LARGE`) before parsing.

## Migration `0005_reliability_and_integrity.sql` Rollout
1. **Apply migration BEFORE deploying the updated API build**, because transaction queries select `transactions.recurring_bill_id`.
2. In Supabase SQL Editor (or via `pnpm db:migrate`), run `supabase/migrations/0005_reliability_and_integrity.sql`.
3. Deploy the application on Render; verify `/api/health/live` and `/api/health`.
4. **Rollback:** Reverting the API build is safe while `0005` remains applied (all new columns/tables are additive and nullable). Do not drop `idempotency_keys` or `recurring_bill_id` unless traffic has rolled back.

## Migrations `0006_security_recovery_and_sessions.sql` & `0007_security_events.sql` Rollout
1. **Apply both migrations BEFORE deploying the updated API build**, because session lookups read `sessions.public_id` and `sessions.auth_time`.
2. In Supabase SQL Editor (or via `pnpm db:migrate`), apply `0006_security_recovery_and_sessions.sql` and `0007_security_events.sql`.
3. Configure optional Render environment variables as needed:
   - `RESEND_API_KEY` + `EMAIL_FROM` (verified sender domain with SPF/DKIM/DMARC) — enables Forgot Password; leave unset to keep it hidden via `/api/auth/providers`.
   - `DATABASE_CA_CERT` (Supabase root CA PEM) + `DATABASE_SSL_REJECT_UNAUTHORIZED="true"` — enables strict PostgreSQL TLS certificate verification.
   - `TRUST_PROXY_CF="true"` — set **only** if a custom domain sits behind your own Cloudflare zone.
