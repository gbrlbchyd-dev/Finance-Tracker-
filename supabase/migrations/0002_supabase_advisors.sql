-- Finance Tracker — Supabase Advisors & FK Index Hardening (0002_supabase_advisors.sql)
-- Applied inside a transaction by apps/api/src/db/migrate.ts (or Supabase SQL Editor).
--
-- Addresses supabase-postgres-best-practices checks:
-- - Partial FK indexes for DELETE SET NULL operations and budget spend queries.
-- - Fixed search_path on public.set_updated_at() trigger function.
-- - Explicit REVOKE of public Data API roles (guarded so plain PostgreSQL stays portable).
-- - Enables RLS on public.schema_migrations if it already exists.

-- 1. Missing partial FK indexes
CREATE INDEX IF NOT EXISTS transactions_user_category_idx
  ON public.transactions (user_id, category_id)
  WHERE category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS recurring_bills_user_account_idx
  ON public.recurring_bills (user_id, account_id)
  WHERE account_id IS NOT NULL;

-- 2. Lock down function search_path against mutable search_path advisor warnings
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 3. Defense-in-depth: revoke public Data API privileges on app tables
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE
      public.users,
      public.sessions,
      public.recovery_codes,
      public.accounts,
      public.categories,
      public.transactions,
      public.recurring_bills,
      public.budgets
    FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE
      public.users,
      public.sessions,
      public.recovery_codes,
      public.accounts,
      public.categories,
      public.transactions,
      public.recurring_bills,
      public.budgets
    FROM authenticated;
  END IF;

  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      REVOKE ALL ON TABLE public.schema_migrations FROM anon;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      REVOKE ALL ON TABLE public.schema_migrations FROM authenticated;
    END IF;
  END IF;
END;
$$;
