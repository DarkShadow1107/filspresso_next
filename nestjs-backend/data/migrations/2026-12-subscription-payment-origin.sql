-- Keep what the customer actually saw and paid for a subscription.
--
-- The ledger amount is still `amount_ron`: every subscription charge is settled in
-- the RON price. A checkout presented in TRY (or any supported currency) also needs
-- the original amount, the currency and the rate used at that moment. Recomputing
-- those later from today's rate would rewrite history.
--
-- Existing rows intentionally stay NULL. Their original currency and rate were not
-- recorded, so they cannot be reconstructed exactly; the UI must show the stored RON
-- amount and card rather than invent a conversion.

ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS original_amount NUMERIC(18,2);
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS original_currency VARCHAR(3);
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(18,6);
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS conversion_fee_percent NUMERIC(5,2);
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS rate_source VARCHAR(40);
ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS rate_captured_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'subscription_payments_origin_check') THEN
    ALTER TABLE subscription_payments
      ADD CONSTRAINT subscription_payments_origin_check
      CHECK (original_currency IS NULL OR
             (original_amount > 0 AND exchange_rate > 0 AND currency = 'RON'));
  END IF;
END $$;

COMMENT ON COLUMN subscription_payments.original_amount IS
  'Amount in original_currency at checkout; amount_ron remains the settled RON ledger value.';
COMMENT ON COLUMN subscription_payments.exchange_rate IS
  'Units of original_currency per 1 RON, captured when the payment was recorded.';

-- If a card statement supplies the exact original amount and rate for one historical
-- receipt, an operator can backfill that row explicitly. Never infer it from today's rate:
--
-- BEGIN;
-- UPDATE subscription_payments
--    SET original_amount = <statement amount>,
--        original_currency = '<ISO code>',
--        exchange_rate = <statement rate, original units per 1 RON>,
--        conversion_fee_percent = <fee shown at checkout>,
--        rate_source = 'manual_statement',
--        rate_captured_at = <payment timestamp>
--  WHERE id = <payment id> AND original_currency IS NULL;
-- COMMIT;
