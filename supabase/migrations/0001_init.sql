-- Finance Tracker — Initial Schema (0001_init.sql)
-- Target: PostgreSQL 15+ (Supabase Shared Pooler, Session Mode, IPv4 :5432, SSL)
-- Applied inside a transaction by apps/api/src/db/migrate.ts.
--
-- Standards & Security Notes:
-- - ISO 4217: 3-letter uppercase currency codes + integer minor units (BIGINT).
-- - ISO 8601: DATE (YYYY-MM-DD), CHAR(7) (YYYY-MM), UTC TIMESTAMPTZ.
-- - OWASP/ASVS: sessions.id stores SHA-256 hash of opaque cookie token.
-- - Tenant isolation: composite FKs (id, user_id) prevent cross-user references.
-- - Supabase defense-in-depth: RLS enabled with zero anon/authenticated policies
--   so PostgREST cannot expose tables while the Hono API connects server-side.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Reusable audit timestamp trigger (ISO/IEC 27001 auditability)
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- users
-- ----------------------------------------------------------------------------
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL CHECK (char_length(btrim(email)) > 0),
  password_hash TEXT NOT NULL,
  default_currency CHAR(3) NOT NULL DEFAULT 'PHP' CHECK (default_currency ~ '^[A-Z]{3}$'),
  pay_cycle_next_date DATE,
  onboarding_completed_at TIMESTAMPTZ,
  totp_secret_encrypted TEXT,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT users_totp_secret_required CHECK (NOT totp_enabled OR totp_secret_encrypted IS NOT NULL)
);

CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email));

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- sessions (id stores SHA-256 hex digest of the opaque session cookie token)
-- ----------------------------------------------------------------------------
CREATE TABLE sessions (
  id TEXT PRIMARY KEY CHECK (char_length(id) >= 32),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

-- ----------------------------------------------------------------------------
-- recovery_codes (single-use hashed backup codes for optional TOTP 2FA)
-- ----------------------------------------------------------------------------
CREATE TABLE recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX recovery_codes_user_unused_idx
  ON recovery_codes (user_id)
  WHERE used_at IS NULL;

-- ----------------------------------------------------------------------------
-- accounts (wallets, bank accounts, e-wallets, savings, credit, cash)
-- ----------------------------------------------------------------------------
CREATE TABLE accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
  type TEXT NOT NULL CHECK (type IN ('cash', 'bank', 'e_wallet', 'savings', 'credit', 'other')),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  opening_balance_minor BIGINT NOT NULL DEFAULT 0,
  is_liquid BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT accounts_id_user_id_key UNIQUE (id, user_id)
);

CREATE INDEX accounts_user_id_idx ON accounts (user_id);

CREATE TRIGGER accounts_set_updated_at
  BEFORE UPDATE ON accounts
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- categories
-- ----------------------------------------------------------------------------
CREATE TABLE categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  CONSTRAINT categories_id_user_id_key UNIQUE (id, user_id)
);

CREATE UNIQUE INDEX categories_user_kind_name_lower_idx
  ON categories (user_id, kind, lower(name));

-- ----------------------------------------------------------------------------
-- transactions (immutable minor-unit ledger; transfers linked via transfer_pair_id)
-- ----------------------------------------------------------------------------
CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL,
  category_id UUID,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer_in', 'transfer_out', 'adjustment')),
  amount_minor BIGINT NOT NULL,
  occurred_on DATE NOT NULL,
  note TEXT CHECK (note IS NULL OR char_length(note) <= 500),
  transfer_pair_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT transactions_account_tenant_fk
    FOREIGN KEY (account_id, user_id)
    REFERENCES accounts (id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT transactions_category_tenant_fk
    FOREIGN KEY (category_id, user_id)
    REFERENCES categories (id, user_id)
    ON DELETE SET NULL (category_id),
  CONSTRAINT transactions_amount_sign_check
    CHECK (
      (type = 'adjustment' AND amount_minor <> 0)
      OR (type <> 'adjustment' AND amount_minor > 0)
    ),
  CONSTRAINT transactions_transfer_pair_check
    CHECK (
      (type IN ('transfer_in', 'transfer_out') AND transfer_pair_id IS NOT NULL AND category_id IS NULL)
      OR (type NOT IN ('transfer_in', 'transfer_out') AND transfer_pair_id IS NULL)
    )
);

CREATE INDEX transactions_user_occurred_idx
  ON transactions (user_id, occurred_on DESC, created_at DESC);

CREATE INDEX transactions_user_account_idx
  ON transactions (user_id, account_id);

CREATE UNIQUE INDEX transactions_transfer_pair_type_idx
  ON transactions (transfer_pair_id, type)
  WHERE transfer_pair_id IS NOT NULL;

CREATE TRIGGER transactions_set_updated_at
  BEFORE UPDATE ON transactions
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- recurring_bills (supports recurring bills and finite loan installments)
-- ----------------------------------------------------------------------------
CREATE TABLE recurring_bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) > 0),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  due_day SMALLINT NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  next_due_date DATE NOT NULL,
  remaining_installments INT CHECK (remaining_installments IS NULL OR remaining_installments >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT recurring_bills_account_tenant_fk
    FOREIGN KEY (account_id, user_id)
    REFERENCES accounts (id, user_id)
    ON DELETE SET NULL (account_id)
);

CREATE INDEX recurring_bills_user_due_idx
  ON recurring_bills (user_id, status, next_due_date);

CREATE TRIGGER recurring_bills_set_updated_at
  BEFORE UPDATE ON recurring_bills
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------------------
-- budgets (monthly category spending limits)
-- ----------------------------------------------------------------------------
CREATE TABLE budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id UUID NOT NULL,
  month CHAR(7) NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  limit_minor BIGINT NOT NULL CHECK (limit_minor >= 0),
  rollover BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT budgets_user_category_month_key UNIQUE (user_id, category_id, month),
  CONSTRAINT budgets_category_tenant_fk
    FOREIGN KEY (category_id, user_id)
    REFERENCES categories (id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX budgets_user_month_idx ON budgets (user_id, month);

-- ----------------------------------------------------------------------------
-- Supabase PostgREST lockdown: enable RLS with no anon/authenticated policies.
-- Server-side Hono API connects with postgres.<project-ref> and scopes every
-- query explicitly by authenticated user_id.
-- ----------------------------------------------------------------------------
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE recurring_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE budgets ENABLE ROW LEVEL SECURITY;
