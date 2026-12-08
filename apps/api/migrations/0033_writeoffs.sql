-- Feedback 5 Dec 2026: a short payment accepted as a loss. A customer owes 98,010 and pays 98,000: the 10 rupees are
-- written off, counted as settled money on the bill, so the balance due is nil. Not a GST adjustment (that is a credit
-- note); it is the shop's own loss. Reversed, never deleted.
CREATE TABLE invoice_writeoffs (
  id TEXT PRIMARY KEY NOT NULL,
  invoice_id TEXT NOT NULL REFERENCES invoices (id),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  reason TEXT,
  write_off_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  reversed_at TEXT,
  reversed_by TEXT,
  reverse_reason TEXT
);
--> statement-breakpoint
CREATE INDEX invoice_writeoffs_invoice_idx ON invoice_writeoffs (invoice_id);
--> statement-breakpoint
CREATE TRIGGER invoice_writeoffs_no_delete BEFORE DELETE ON invoice_writeoffs
BEGIN
  SELECT RAISE(ABORT, 'write-offs are reversed, never deleted');
END;
--> statement-breakpoint
CREATE TRIGGER invoice_writeoffs_no_edit BEFORE UPDATE ON invoice_writeoffs
WHEN NEW.amount_paise <> OLD.amount_paise OR NEW.invoice_id <> OLD.invoice_id OR NEW.write_off_date <> OLD.write_off_date
BEGIN
  SELECT RAISE(ABORT, 'write-offs are reversed, not changed');
END;
