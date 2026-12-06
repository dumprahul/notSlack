-- P7 portal: people sign in with Privy (email / passkey). Members no longer need a Slack id, and a business
-- carries its onboarding progress (the portal polls it while the owner's wallet signs the setup batches).

ALTER TABLE member
  ALTER COLUMN slack_user_id DROP NOT NULL,
  ADD COLUMN email         text,              -- lowercase; how a portal login finds its member row
  ADD COLUMN privy_user_id text;              -- set on first portal login
CREATE UNIQUE INDEX member_email ON member (business_id, email) WHERE email IS NOT NULL;

ALTER TABLE business
  ADD COLUMN name                text,
  ADD COLUMN owner_privy_user_id text,        -- the Privy user whose embedded wallet is owner_wallet
  ADD COLUMN onboarding          jsonb NOT NULL DEFAULT '{}';   -- { status, step, log[], error, state, setup }
CREATE INDEX business_owner_privy ON business (owner_privy_user_id);
