CREATE INDEX customer_organization_id_phone_idx ON customer(organization_id, phone);

-- Keep both distributed codes without relaxing the unique primary code per card.
CREATE TABLE referral_code_alias (
  id uuid PRIMARY KEY,
  referral_code_id uuid NOT NULL REFERENCES referral_code(id) ON DELETE CASCADE ON UPDATE CASCADE,
  code varchar(20) NOT NULL,
  created_at timestamptz(3) NOT NULL
);
CREATE INDEX referral_code_alias_referral_code_id_idx ON referral_code_alias(referral_code_id);
CREATE INDEX referral_code_alias_code_idx ON referral_code_alias(code);

-- Keep the original account of every entry moved by a transfer. In particular
-- a debit made before the merge must never consume the other card's credits.
ALTER TABLE loyalty_transaction ADD COLUMN original_account_id uuid;

CREATE OR REPLACE FUNCTION loyalty_transaction_no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- The only change allowed besides clearing a deleted appointment is moving
  -- an intact history to the matching account with a recorded transfer.
  IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    IF NEW.original_account_id IS DISTINCT FROM coalesce(OLD.original_account_id, OLD.account_id)
       OR NOT EXISTS (
         SELECT 1 FROM loyalty_account src
         JOIN loyalty_account dst ON dst.program_id = src.program_id AND dst.currency = src.currency
         JOIN loyalty_transaction entry ON entry.account_id = dst.id
         WHERE src.id = OLD.account_id AND dst.id = NEW.account_id
           AND entry.dedupe_key = 'merge-in:' || src.id::text
           AND entry.type = 'adjust' AND entry.points = src.balance
       ) THEN
      RAISE EXCEPTION 'loyalty_transaction rows are append-only';
    END IF;
  ELSIF NEW.original_account_id IS DISTINCT FROM OLD.original_account_id THEN
    RAISE EXCEPTION 'loyalty_transaction rows are append-only';
  END IF;
  IF (to_jsonb(NEW) - '{account_id,original_account_id,appointment_id}'::text[])
       IS DISTINCT FROM (to_jsonb(OLD) - '{account_id,original_account_id,appointment_id}'::text[])
    OR (NEW.appointment_id IS NOT NULL AND NEW.appointment_id IS DISTINCT FROM OLD.appointment_id)
  THEN
    RAISE EXCEPTION 'loyalty_transaction rows are append-only';
  END IF;
  RETURN NEW;
END;
$$;
