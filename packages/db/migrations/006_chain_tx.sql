-- Every on-chain transaction that belongs to a business, tagged (set_recipient.request, pay.submit, gas.fund …).
-- Written by the Indexer (any tx that emits logs from the business's 0xGov or vault, or moves tokens in or out of
-- the vault) and by the services that send txs the chain scan can't see (gas top-ups to team wallets).
CREATE TABLE chain_tx (
  business_id  uuid        NOT NULL REFERENCES business(id),
  hash         text        NOT NULL,          -- lowercase
  block        bigint,
  at           timestamptz,
  from_address text        NOT NULL,          -- lowercase
  to_address   text,                          -- lowercase; NULL for contract creation
  value        numeric(78,0) NOT NULL DEFAULT 0,
  tag          text        NOT NULL,          -- machine tag, e.g. set_recipient.request
  label        text        NOT NULL,          -- what a person reads, e.g. "Request: add supplier 0xA2fB…"
  status       text        NOT NULL,          -- success | reverted | pending
  gas_used     bigint,
  fee_wei      numeric(78,0),
  request_id   uuid        REFERENCES request(id),
  details      jsonb       NOT NULL DEFAULT '{}',
  source       text        NOT NULL,          -- indexer | orchestrator | relayer
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, hash)
);
CREATE INDEX chain_tx_business_block ON chain_tx (business_id, block DESC NULLS FIRST, created_at DESC);

-- On Supabase the public schema is reachable through the Data API; only the backend (postgres role) reads this.
ALTER TABLE chain_tx ENABLE ROW LEVEL SECURITY;
