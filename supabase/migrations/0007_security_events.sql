-- Paymargin — User-Visible Security Activity Log (0007_security_events.sql)
-- Applied transactionally by apps/api/src/db/migrate.ts (or Supabase SQL Editor).
-- Additive and idempotent so rolling deploys remain backward-compatible.
--
-- Security & Privacy notes:
-- - Allowlisted event_type enum with zero emails, passwords, tokens, or financial payloads.
-- - Masked ip_hint (/24 IPv4 or /48 IPv6 prefix only) and sanitized user_agent.
-- - ON DELETE CASCADE ensures full erasure when a user deletes their account.
-- - RLS enabled with zero anon/authenticated policies to keep PostgREST locked down.

CREATE TABLE IF NOT EXISTS public.security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'login_success',
      'login_failed',
      'mfa_failed',
      'password_changed',
      'password_reset_requested',
      'password_reset_completed',
      'totp_enabled',
      'totp_disabled',
      'recovery_codes_regenerated',
      'sessions_revoked',
      'export_downloaded',
      'backup_imported'
    )
  ),
  ip_hint TEXT CHECK (ip_hint IS NULL OR char_length(ip_hint) <= 64),
  user_agent TEXT CHECK (user_agent IS NULL OR char_length(user_agent) <= 256),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS security_events_user_created_idx
  ON public.security_events (user_id, created_at DESC);

ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.security_events FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.security_events FROM authenticated;
  END IF;
END;
$$;
