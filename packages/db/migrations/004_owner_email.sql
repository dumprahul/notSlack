-- The owner's sign-in email next to their Privy user id, so support can find a business by the email the owner
-- logs in with. Ownership itself stays on owner_privy_user_id (that user's embedded wallet is the owner key).
ALTER TABLE business ADD COLUMN owner_email text;   -- lowercase
CREATE INDEX business_owner_email ON business (owner_email);
