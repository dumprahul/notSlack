-- Spec §13.4. The database is a cache of on-chain state plus the off-chain bits (Slack ids, signer refs).
-- The chain is the source of truth: the Indexer overwrites statuses from TransactionEvent logs.

CREATE TABLE business (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              text NOT NULL UNIQUE,
  chain_id          integer NOT NULL DEFAULT 84532,
  owner_wallet      text NOT NULL,
  gov_account       text UNIQUE,                 -- 0xGov (Bloxchain account), lowercase
  vault             text UNIQUE,                 -- 0xVault, lowercase
  factory           text NOT NULL,
  slack_team_id     text UNIQUE,
  approvals_channel text,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE token_policy (                       -- cache of vault.tokenPolicy(token)
  business_id            uuid NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  token                  text NOT NULL CHECK (token IN ('USDC', 'OpenUSD', 'ETH')),
  enabled                boolean NOT NULL,
  fast_cap               numeric(78,0) NOT NULL,
  daily_limit            numeric(78,0) NOT NULL,
  agent_cap              numeric(78,0) NOT NULL,
  agent_daily_limit      numeric(78,0) NOT NULL,
  auto_cap               numeric(78,0) NOT NULL,
  auto_daily_limit       numeric(78,0) NOT NULL,
  swap_cap               numeric(78,0) NOT NULL,
  daily_swap_limit       numeric(78,0) NOT NULL,
  agent_swap_cap         numeric(78,0) NOT NULL,
  agent_daily_swap_limit numeric(78,0) NOT NULL,
  synced_at              timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, token)
);

-- Humans (from Slack) and agents share the "principal" idea: a wallet the Signer Service can sign for.
CREATE TABLE member (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  slack_user_id text NOT NULL,
  display_name  text,
  signer_ref    text NOT NULL,                     -- Privy wallet id, or "local:<NAME>" in dev
  address       text NOT NULL,                     -- lowercase
  roles         text[] NOT NULL DEFAULT '{}',
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, slack_user_id),
  UNIQUE (business_id, address)
);

CREATE TABLE agent (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name          text NOT NULL,
  signer_ref    text NOT NULL,
  auth_key_ref  text,                              -- KMS reference for its Privy authorization key
  api_key_hash  text UNIQUE,                       -- sha256 of the agent's MCP API key
  address       text NOT NULL,
  roles         text[] NOT NULL DEFAULT '{}',
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, name),
  UNIQUE (business_id, address)
);

-- One row per treasury action. status follows the Bloxchain record once it exists.
CREATE TABLE request (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  uuid NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  request_key  text NOT NULL UNIQUE,               -- bytes32 id passed to the vault (replay key)
  fn           text NOT NULL,                      -- pay / payLarge / agentPay / agentAutoPay / swap / agentSwap / pause / ...
  token        text,
  amount       numeric(78,0),
  supplier     text,
  ref          text,                               -- invoice ref
  requester    text NOT NULL,                      -- wallet that requested / signed the one-sig
  blox_tx_id   numeric(78,0),
  status       text NOT NULL DEFAULT 'NEW' CHECK (status IN
                 ('NEW', 'REQUESTED', 'PENDING', 'APPROVING', 'COMPLETED', 'FAILED', 'CANCELLED', 'EXPIRED', 'ERROR')),
  release_at   timestamptz,
  deadline     timestamptz,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, blox_tx_id)
);
CREATE INDEX request_open ON request (business_id, status) WHERE status IN ('NEW', 'REQUESTED', 'PENDING', 'APPROVING');

CREATE TABLE approval (
  id           bigserial PRIMARY KEY,
  request_id   uuid NOT NULL REFERENCES request(id) ON DELETE CASCADE,
  signer       text NOT NULL,
  action       text NOT NULL,                      -- SIGN_META_APPROVE / SIGN_META_CANCEL / SIGN_META_REQUEST_AND_APPROVE / ...
  sig_hash     text NOT NULL,                      -- keccak of the signature (never store the signature itself)
  submitted_tx text,
  at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE execution (
  id           bigserial PRIMARY KEY,
  request_id   uuid NOT NULL REFERENCES request(id) ON DELETE CASCADE,
  tx_hash      text NOT NULL,
  block        bigint NOT NULL,
  inner_status text NOT NULL,                      -- COMPLETED / FAILED / CANCELLED
  amount_out   numeric(78,0),
  error        text,                               -- decoded vault / Bloxchain error name
  gas_used     numeric(78,0),
  at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, tx_hash)
);

CREATE TABLE audit_event (
  id           bigserial PRIMARY KEY,
  business_id  uuid REFERENCES business(id) ON DELETE SET NULL,
  actor        text NOT NULL,                      -- wallet, slack user, agent name or service
  action       text NOT NULL,
  source       text NOT NULL,                      -- slack / mcp / portal / signer / relayer / indexer
  payload      jsonb NOT NULL DEFAULT '{}',
  payload_hash text NOT NULL,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_by_business ON audit_event (business_id, at DESC);

CREATE TABLE indexer_cursor (
  gov_account text PRIMARY KEY,
  last_block  bigint NOT NULL
);
