-- Slack integration: one-time connect codes, the owner's Slack identity and wallet id (so Slack can ask the
-- portal's session signer to sign owner actions), and member Slack ids linked by email.
ALTER TABLE business ADD COLUMN IF NOT EXISTS owner_slack_user_id text;
ALTER TABLE business ADD COLUMN IF NOT EXISTS owner_wallet_id text;      -- Privy wallet id of the owner's embedded wallet

CREATE TABLE IF NOT EXISTS slack_connect (
  code        text PRIMARY KEY,                     -- NS-XXXX-XXXX, typed once in Slack: /notslack connect <code>
  business_id uuid NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- On Supabase the public schema is reachable through the Data API; only the backend (postgres role) reads this.
ALTER TABLE slack_connect ENABLE ROW LEVEL SECURITY;
