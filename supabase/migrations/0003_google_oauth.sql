-- Paymargin — Optional Google OAuth / OIDC Identity Support (0003_google_oauth.sql)
-- Applied inside a transaction by apps/api/src/db/migrate.ts (or Supabase SQL Editor).
--
-- Security notes:
-- - Allows passwordless OAuth users (`password_hash` nullable).
-- - Links Google accounts by stable OIDC `sub` (`provider_user_id`).
-- - Enables Row Level Security and revokes public Data API role grants so
--   Supabase Advisors stay clean while the Hono API connects server-side.

ALTER TABLE public.users
  ALTER COLUMN password_hash DROP NOT NULL;

CREATE TABLE IF NOT EXISTS public.oauth_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google')),
  provider_user_id TEXT NOT NULL CHECK (char_length(btrim(provider_user_id)) > 0),
  email TEXT NOT NULL CHECK (char_length(btrim(email)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT oauth_identities_provider_sub_key UNIQUE (provider, provider_user_id),
  CONSTRAINT oauth_identities_user_provider_key UNIQUE (user_id, provider)
);

CREATE INDEX IF NOT EXISTS oauth_identities_user_id_idx
  ON public.oauth_identities (user_id);

ALTER TABLE public.oauth_identities ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.oauth_identities FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.oauth_identities FROM authenticated;
  END IF;
END;
$$;
