-- A business can have its own broadcaster (the address allowed to submit its signed actions), chosen in setup.
-- NULL = the shared notSlack relayer. Otherwise a signer ref the Relayer submits with (privy:<walletId>).
ALTER TABLE business
  ADD COLUMN broadcaster_ref     text,
  ADD COLUMN broadcaster_address text;   -- lowercase
