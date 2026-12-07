-- Feedback 5 Dec 2026: a refund is a document (a printed voucher), so it gets a number from its own series RFD, for every refund
-- however it was made (refund on a payment, or refund when an order is cancelled). A trigger gives the number in the same
-- statement as the insert, so a failed insert uses no number. Refunds made before this migration stay without a number.
ALTER TABLE payment_refunds ADD COLUMN refund_no TEXT;
--> statement-breakpoint
ALTER TABLE payment_refunds ADD COLUMN fy TEXT;
--> statement-breakpoint
ALTER TABLE payment_refunds ADD COLUMN serial INTEGER;
--> statement-breakpoint
CREATE TRIGGER payment_refunds_number AFTER INSERT ON payment_refunds
WHEN NEW.refund_no IS NULL
BEGIN
  INSERT INTO number_series (series, fy, last_no)
  VALUES ('RFD',
    CASE WHEN CAST(substr(NEW.refund_date, 6, 2) AS INTEGER) >= 4
         THEN substr(NEW.refund_date, 1, 4) || '-' || substr(CAST(CAST(substr(NEW.refund_date, 1, 4) AS INTEGER) + 1 AS TEXT), 3, 2)
         ELSE CAST(CAST(substr(NEW.refund_date, 1, 4) AS INTEGER) - 1 AS TEXT) || '-' || substr(NEW.refund_date, 3, 2) END,
    1)
  ON CONFLICT (series, fy) DO UPDATE SET last_no = last_no + 1;
  UPDATE payment_refunds
  SET fy = CASE WHEN CAST(substr(NEW.refund_date, 6, 2) AS INTEGER) >= 4
                THEN substr(NEW.refund_date, 1, 4) || '-' || substr(CAST(CAST(substr(NEW.refund_date, 1, 4) AS INTEGER) + 1 AS TEXT), 3, 2)
                ELSE CAST(CAST(substr(NEW.refund_date, 1, 4) AS INTEGER) - 1 AS TEXT) || '-' || substr(NEW.refund_date, 3, 2) END
  WHERE id = NEW.id;
  UPDATE payment_refunds
  SET serial = (SELECT last_no FROM number_series WHERE series = 'RFD' AND fy = (SELECT fy FROM payment_refunds WHERE id = NEW.id))
  WHERE id = NEW.id;
  UPDATE payment_refunds
  SET refund_no = COALESCE(json_extract((SELECT value_json FROM settings WHERE key = 'numbering'), '$.prefixes.RFD'), 'RFD') || '-'
      || CASE WHEN json_extract((SELECT value_json FROM settings WHERE key = 'numbering'), '$.fyInNumber') = 1 THEN fy || '-' ELSE '' END
      || printf('%0' || COALESCE(json_extract((SELECT value_json FROM settings WHERE key = 'numbering'), '$.padDigits'), 4) || 'd', serial)
  WHERE id = NEW.id;
END;
