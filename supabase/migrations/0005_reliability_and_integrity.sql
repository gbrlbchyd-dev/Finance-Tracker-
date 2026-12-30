-- Paymargin — Reliability & Integrity (0005_reliability_and_integrity.sql)
-- Applied transactionally by apps/api/src/db/migrate.ts (or Supabase SQL Editor).
-- Additive and idempotent so rolling deploys remain backward-compatible.
--
-- Notes:
-- - Adds `idempotency_keys` to guarantee safe retries for bill payments,
--   transactions, and paired transfers without double-charging or skipping cycles.
-- - Adds nullable `transactions.recurring_bill_id` with a composite tenant FK
--   (recurring_bill_id, user_id) so bill payments remain linked across renames.
-- - RLS enabled with zero anon/authenticated policies to keep PostgREST locked down.

CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (char_length(btrim(key)) BETWEEN 1 AND 128),
  method TEXT NOT NULL CHECK (method IN ('POST', 'PUT', 'PATCH', 'DELETE')),
  path TEXT NOT NULL CHECK (char_length(path) BETWEEN 1 AND 256),
  request_hash CHAR(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  status_code INT NOT NULL CHECK (status_code BETWEEN 200 AND 299),
  response_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, key, method, path)
);

CREATE INDEX IF NOT EXISTS idempotency_keys_created_at_idx
  ON public.idempotency_keys (created_at);

ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.idempotency_keys FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.idempotency_keys FROM authenticated;
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'recurring_bills_id_user_id_key'
  ) THEN
    ALTER TABLE public.recurring_bills
      ADD CONSTRAINT recurring_bills_id_user_id_key UNIQUE (id, user_id);
  END IF;
END;
$$;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS recurring_bill_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'transactions_recurring_bill_tenant_fk'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_recurring_bill_tenant_fk
      FOREIGN KEY (recurring_bill_id, user_id)
      REFERENCES public.recurring_bills (id, user_id)
      ON DELETE SET NULL (recurring_bill_id);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS transactions_user_recurring_bill_idx
  ON public.transactions (user_id, recurring_bill_id, occurred_on DESC)
  WHERE recurring_bill_id IS NOT NULL;
