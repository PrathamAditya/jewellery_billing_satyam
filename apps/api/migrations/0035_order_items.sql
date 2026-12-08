-- Spec 016b: the items of an order. Each item has its own weight, labour, optional locked gold rate, hallmark and extra-work
-- flags, and a ready flag. Items are never deleted: a removed item keeps its row with removed_at set. Once an order is billed
-- the figures of its items are frozen (billed_json).
CREATE TABLE order_items (
  id TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders (id),
  line_no INTEGER NOT NULL,
  description TEXT NOT NULL,
  purity TEXT NOT NULL,
  hsn TEXT NOT NULL DEFAULT '7113' CHECK (hsn IN ('7113', '9988')),
  gross_weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (gross_weight_mg >= 0),
  net_weight_mg INTEGER NOT NULL CHECK (net_weight_mg > 0),
  polish_bps INTEGER NOT NULL DEFAULT 0 CHECK (polish_bps >= 0 AND polish_bps <= 10000),
  labour_rate_paise_per_kg INTEGER NOT NULL DEFAULT 0 CHECK (labour_rate_paise_per_kg >= 0),
  gold_rate_paise_per_kg INTEGER CHECK (gold_rate_paise_per_kg IS NULL OR gold_rate_paise_per_kg > 0),
  rate_fixed_on TEXT,
  notes TEXT,
  needs_hallmark INTEGER NOT NULL DEFAULT 0 CHECK (needs_hallmark IN (0, 1)),
  hallmark_done INTEGER NOT NULL DEFAULT 0 CHECK (hallmark_done IN (0, 1)),
  extra_work TEXT,
  extra_work_done INTEGER NOT NULL DEFAULT 0 CHECK (extra_work_done IN (0, 1)),
  ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
  ready_at TEXT,
  removed_at TEXT,
  removed_by TEXT,
  remove_reason TEXT,
  billed_invoice_id TEXT,
  billed_at TEXT,
  billed_json TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX order_items_order_line_unique ON order_items (order_id, line_no);
--> statement-breakpoint
CREATE INDEX order_items_order_idx ON order_items (order_id);
--> statement-breakpoint
CREATE TRIGGER order_items_no_delete BEFORE DELETE ON order_items
BEGIN
  SELECT RAISE(ABORT, 'order_items rows are voided, never deleted');
END;
--> statement-breakpoint
-- A billed item keeps the figures it was billed with (spec 016b R9).
CREATE TRIGGER order_items_billed_frozen BEFORE UPDATE ON order_items
WHEN OLD.billed_invoice_id IS NOT NULL AND (
     NEW.net_weight_mg <> OLD.net_weight_mg OR NEW.gross_weight_mg <> OLD.gross_weight_mg OR NEW.polish_bps <> OLD.polish_bps
  OR NEW.labour_rate_paise_per_kg <> OLD.labour_rate_paise_per_kg OR NEW.gold_rate_paise_per_kg IS NOT OLD.gold_rate_paise_per_kg
  OR NEW.description <> OLD.description OR NEW.purity <> OLD.purity OR NEW.hsn <> OLD.hsn
  OR NEW.billed_json IS NOT OLD.billed_json OR NEW.billed_invoice_id IS NOT OLD.billed_invoice_id OR NEW.removed_at IS NOT OLD.removed_at)
BEGIN
  SELECT RAISE(ABORT, 'order item is billed and frozen');
END;
