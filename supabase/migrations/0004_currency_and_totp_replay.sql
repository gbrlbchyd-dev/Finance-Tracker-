-- Paymargin — Per-record Currency Isolation & TOTP Replay Protection (0004_currency_and_totp_replay.sql)
-- Applied inside a transaction by apps/api/src/db/migrate.ts (or Supabase SQL Editor).
--
-- Integrity & Security notes:
-- - Adds explicit ISO 4217 `currency` columns to `recurring_bills` and `budgets`,
--   backfilled from `users.default_currency` so changing default_currency never
--   re-interprets existing minor-unit bill or budget amounts in another currency.
-- - Adds `users.totp_last_used_step` so a 6-digit TOTP code cannot be replayed
--   within its acceptance window.

ALTER TABLE public.recurring_bills
  ADD COLUMN IF NOT EXISTS currency CHAR(3);

UPDATE public.recurring_bills rb
SET currency = u.default_currency
FROM public.users u
WHERE rb.user_id = u.id
  AND rb.currency IS NULL;

ALTER TABLE public.recurring_bills
  ALTER COLUMN currency SET DEFAULT 'PHP',
  ALTER COLUMN currency SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'recurring_bills_currency_check'
  ) THEN
    ALTER TABLE public.recurring_bills
      ADD CONSTRAINT recurring_bills_currency_check CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
END;
$$;

ALTER TABLE public.budgets
  ADD COLUMN IF NOT EXISTS currency CHAR(3);

UPDATE public.budgets b
SET currency = u.default_currency
FROM public.users u
WHERE b.user_id = u.id
  AND b.currency IS NULL;

ALTER TABLE public.budgets
  ALTER COLUMN currency SET DEFAULT 'PHP',
  ALTER COLUMN currency SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'budgets_currency_check'
  ) THEN
    ALTER TABLE public.budgets
      ADD CONSTRAINT budgets_currency_check CHECK (currency ~ '^[A-Z]{3}$');
  END IF;
END;
$$;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS totp_last_used_step BIGINT;
