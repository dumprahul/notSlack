-- P6: suppliers are picked by name (Slack / MCP never type addresses); swaps need the output side.

CREATE TABLE supplier (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name        text NOT NULL,
  address     text NOT NULL,                -- lowercase; must also be isSupplier on the vault
  auto_pay    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, name),
  UNIQUE (business_id, address)
);
CREATE UNIQUE INDEX supplier_name_ci ON supplier (business_id, lower(name));

ALTER TABLE request
  ADD COLUMN token_out text,
  ADD COLUMN reason    text,                -- free text from the requester / vetoer
  ADD COLUMN details   jsonb NOT NULL DEFAULT '{}';
