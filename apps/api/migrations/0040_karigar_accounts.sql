-- Karigar account sheet ("hisaab"). One sheet per karigar and date: metal given, received, left in the karigar's boxes,
-- goli wastage, extra deductions, the previous account, and the saved results A to I (milligrams). New tables only.
-- The results are stored as saved and shown as saved (never recomputed on read). An edit keeps the earlier version:
-- the entries of each version stay under their own revision_no, and the previous header is written to record_revisions.

CREATE TABLE karigar_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  karigar_id TEXT NOT NULL REFERENCES karigars (id),
  sheet_date TEXT NOT NULL CHECK (sheet_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  revision_no INTEGER NOT NULL DEFAULT 1 CHECK (revision_no >= 1),
  pct_bps INTEGER NOT NULL CHECK (pct_bps BETWEEN 0 AND 10000),
  f_override_mg INTEGER,
  previous_mg INTEGER NOT NULL,
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  a_mg INTEGER NOT NULL,
  b_mg INTEGER NOT NULL,
  c_mg INTEGER NOT NULL,
  d_mg INTEGER NOT NULL,
  s_mg INTEGER NOT NULL,
  e_mg INTEGER NOT NULL,
  f_mg INTEGER NOT NULL,
  x_mg INTEGER NOT NULL,
  g_mg INTEGER NOT NULL,
  h_mg INTEGER NOT NULL,
  i_mg INTEGER NOT NULL,
  voided_at TEXT,
  voided_by TEXT,
  void_reason TEXT,
  CHECK ((voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL) OR (voided_at IS NOT NULL AND voided_by IS NOT NULL AND void_reason IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX karigar_accounts_karigar_idx ON karigar_accounts (karigar_id, sheet_date, created_at);
--> statement-breakpoint
CREATE TRIGGER karigar_accounts_no_delete BEFORE DELETE ON karigar_accounts
BEGIN
  SELECT RAISE(ABORT, 'karigar_accounts rows are voided, never deleted');
END;
--> statement-breakpoint
CREATE TABLE karigar_account_entries (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES karigar_accounts (id),
  revision_no INTEGER NOT NULL CHECK (revision_no >= 1),
  kind TEXT NOT NULL CHECK (kind IN ('given', 'received', 'box', 'goli', 'extra')),
  sort_no INTEGER NOT NULL CHECK (sort_no >= 1),
  label TEXT NOT NULL DEFAULT '' CHECK (length(label) <= 40),
  weight_mg INTEGER NOT NULL CHECK (weight_mg >= 1),
  separate INTEGER NOT NULL DEFAULT 0 CHECK (separate IN (0, 1) AND (separate = 0 OR kind = 'given')),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX karigar_account_entries_unique ON karigar_account_entries (account_id, revision_no, kind, sort_no);
--> statement-breakpoint
CREATE TRIGGER karigar_account_entries_no_delete BEFORE DELETE ON karigar_account_entries
BEGIN
  SELECT RAISE(ABORT, 'karigar_account_entries rows are never deleted');
END;
--> statement-breakpoint
CREATE TRIGGER karigar_account_entries_no_update BEFORE UPDATE ON karigar_account_entries
BEGIN
  SELECT RAISE(ABORT, 'karigar_account_entries rows are never changed: an edit adds a new revision');
END;
