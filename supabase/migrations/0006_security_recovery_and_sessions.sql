-- Paymargin — Password Recovery, Session Metadata & Durable Rate Limiting (0006_security_recovery_and_sessions.sql)
-- Applied transactionally by apps/api/src/db/migrate.ts (or Supabase SQL Editor).
-- Additive and idempotent so rolling deploys remain backward-compatible.
--
-- Security notes:
-- - password_reset_tokens stores SHA-256 hex digests only (never raw tokens).
-- - sessions gains an opaque public_id UUID so SHA-256 sessions.id is never exposed
--   to clients, plus masked IP prefix hints, sanitized UA, last_seen_at, and auth_time.
-- - rate_limit_buckets persists auth-critical throttling across Render restarts.
-- - RLS enabled with zero anon/authenticated policies to keep PostgREST locked down.

-- ----------------------------------------------------------------------------
-- 1. password_reset_tokens
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_unused_idx
  ON public.password_reset_tokens (user_id)
  WHERE used_at IS NULL;

CREATE INDEX IF NOT EXISTS password_reset_tokens_expires_at_idx
  ON public.password_reset_tokens (expires_at);

ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 2. Extend sessions with opaque public_id & activity/step-up metadata
-- ----------------------------------------------------------------------------
ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS public_id UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS user_agent TEXT,
  ADD COLUMN IF NOT EXISTS ip_hint TEXT,
  ADD COLUMN IF NOT EXISTS auth_time TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS sessions_public_id_idx
  ON public.sessions (public_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sessions_user_agent_len_check'
  ) THEN
    ALTER TABLE public.sessions
      ADD CONSTRAINT sessions_user_agent_len_check
      CHECK (user_agent IS NULL OR char_length(user_agent) <= 256);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sessions_ip_hint_len_check'
  ) THEN
    ALTER TABLE public.sessions
      ADD CONSTRAINT sessions_ip_hint_len_check
      CHECK (ip_hint IS NULL OR char_length(ip_hint) <= 64);
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. rate_limit_buckets (durable fixed-window counters for auth endpoints)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY CHECK (char_length(bucket_key) BETWEEN 1 AND 256),
  count INT NOT NULL CHECK (count >= 1),
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS rate_limit_buckets_reset_at_idx
  ON public.rate_limit_buckets (reset_at);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 4. Defense-in-depth: revoke public Data API role grants
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE
      public.password_reset_tokens,
      public.rate_limit_buckets
    FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE
      public.password_reset_tokens,
      public.rate_limit_buckets
    FROM authenticated;
  END IF;
END;
$$;
