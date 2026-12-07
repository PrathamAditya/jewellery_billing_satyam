import { Hono } from "hono";
import type { ZodError } from "zod";
import {
  hisaabSaveSchema,
  hisaabVoidSchema,
  newId,
  type HisaabDetail,
  type HisaabEntry,
  type HisaabGivenEntry,
  type HisaabListItem,
  type HisaabListResponse,
  type HisaabResult,
} from "@jewellery/shared";
import { calculateKarigarAccount } from "@jewellery/calc";
import type { AppEnv } from "../env";
import { auditStatement } from "../db/audit";
import { classifyReplay } from "../db/idempotency";
import { revisionStatement } from "../db/revisions";
import { readJson } from "../http";

/**
 * Karigar account sheet ("hisaab"): saved sheets of metal given, received, left with the karigar, goli wastage and
 * extra deductions, with the results A to I. Every save is one D1 batch (sheet, entries, audit). The results are stored
 * as saved and read back as saved; the server works them out itself on save and refuses a screen total that differs.
 * An edit adds a new revision (entries of each revision stay readable) and keeps the earlier header in record_revisions.
 */
export const karigarAccountRoutes = new Hono<AppEnv>();

type Row = {
  id: string;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
  karigar_id: string;
  karigar_name: string;
  sheet_date: string;
  revision_no: number;
  pct_bps: number;
  f_override_mg: number | null;
  previous_mg: number;
  notes: string | null;
  a_mg: number;
  b_mg: number;
  c_mg: number;
  d_mg: number;
  s_mg: number;
  e_mg: number;
  f_mg: number;
  x_mg: number;
  g_mg: number;
  h_mg: number;
  i_mg: number;
  voided_at: string | null;
  void_reason: string | null;
};

type EntryRow = { kind: "given" | "received" | "box" | "goli" | "extra"; label: string; weight_mg: number; separate: number };

const SELECT = `SELECT a.*, k.name AS karigar_name FROM karigar_accounts a JOIN karigars k ON k.id = a.karigar_id`;

function validation(error: ZodError) {
  return {
    error: "validation" as const,
    issues: error.issues.map((i) => ({ field: i.path.map((p) => (typeof p === "number" ? String(p + 1) : String(p))).join("."), message: i.message })),
  };
}

const isUniqueError = (e: unknown) => e instanceof Error && /UNIQUE constraint failed/i.test(`${e.message} ${(e as { cause?: Error }).cause?.message ?? ""}`);

const resultOf = (r: Row): HisaabResult => ({ A: r.a_mg, B: r.b_mg, C: r.c_mg, D: r.d_mg, S: r.s_mg, E: r.e_mg, F: r.f_mg, X: r.x_mg, G: r.g_mg, H: r.h_mg, I: r.i_mg });

async function detailOf(db: D1Database, r: Row, revisionNo = r.revision_no): Promise<HisaabDetail> {
  const entries = (
    await db
      .prepare("SELECT kind, label, weight_mg, separate FROM karigar_account_entries WHERE account_id = ?1 AND revision_no = ?2 ORDER BY kind, sort_no")
      .bind(r.id, revisionNo)
      .all<EntryRow>()
  ).results;
  const plain = (kind: EntryRow["kind"]): HisaabEntry[] => entries.filter((e) => e.kind === kind).map((e) => ({ label: e.label, weightMg: e.weight_mg }));
  return {
    id: r.id,
    karigarId: r.karigar_id,
    karigarName: r.karigar_name,
    sheetDate: r.sheet_date,
    revisionNo: r.revision_no,
    pctBps: r.pct_bps,
    fOverrideMg: r.f_override_mg,
    previousMg: r.previous_mg,
    notes: r.notes,
    result: resultOf(r),
    given: entries.filter((e) => e.kind === "given").map((e): HisaabGivenEntry => ({ label: e.label, weightMg: e.weight_mg, separate: e.separate === 1 })),
    received: plain("received"),
    box: plain("box"),
    goli: plain("goli"),
    extra: plain("extra"),
    createdAt: r.created_at,
    createdBy: r.created_by,
    updatedAt: r.updated_at,
    voidedAt: r.voided_at,
    voidReason: r.void_reason,
    isEarlierVersion: false,
  };
}

const loadRow = (db: D1Database, id: string) => db.prepare(`${SELECT} WHERE a.id = ?1`).bind(id).first<Row>();

/** What the content of a save is, so a retry with the same id and the same content is recognised. */
const canon = (v: { sheetDate: string; pctBps: number; fOverrideMg: number | null; previousMg: number; notes: string | null; given: HisaabGivenEntry[]; received: HisaabEntry[]; box: HisaabEntry[]; goli: HisaabEntry[]; extra: HisaabEntry[] }) =>
  JSON.stringify([v.sheetDate, v.pctBps, v.fOverrideMg, v.previousMg, v.notes, v.given, v.received, v.box, v.goli, v.extra]);

type Parsed = ReturnType<typeof hisaabSaveSchema.parse>;

/** Works the sheet out and checks the screen's totals. Returns the result or an error response body. */
function compute(f: Parsed): { ok: true; result: HisaabResult } | { ok: false; status: 400 | 409; body: Record<string, unknown> } {
  const out = calculateKarigarAccount({
    given: f.given.map((g) => ({ weightMg: g.weightMg, separate: g.separate })),
    received: f.received.map((e) => e.weightMg),
    box: f.box.map((e) => e.weightMg),
    goli: f.goli.map((e) => e.weightMg),
    extra: f.extra.map((e) => e.weightMg),
    pctBps: f.pctBps,
    fOverrideMg: f.fOverrideMg,
    previousMg: f.previousMg,
  });
  if (!out.ok) return { ok: false, status: 400, body: { error: "validation", issues: [{ field: "given", message: out.message }] } };
  const r = out.result;
  for (const k of ["A", "B", "C", "D", "E", "F", "G", "H", "I"] as const) {
    if (f.totals[k] !== r[k]) {
      return { ok: false, status: 409, body: { error: "totals_mismatch", message: "The totals on your screen are not the same as the calculation. Reload the page and try again.", field: k, expected: r } };
    }
  }
  return { ok: true, result: r };
}

function entryStatements(db: D1Database, accountId: string, revisionNo: number, f: Parsed, now: string, actor: string) {
  const out: D1PreparedStatement[] = [];
  const add = (kind: string, list: { label: string; weightMg: number; separate?: boolean }[]) =>
    list.forEach((e, i) =>
      out.push(
        db
          .prepare("INSERT INTO karigar_account_entries (id, account_id, revision_no, kind, sort_no, label, weight_mg, separate, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)")
          .bind(newId(), accountId, revisionNo, kind, i + 1, e.label, e.weightMg, e.separate ? 1 : 0, now, actor),
      ),
    );
  add("given", f.given);
  add("received", f.received);
  add("box", f.box);
  add("goli", f.goli);
  add("extra", f.extra);
  return out;
}

const resultColumns = (r: HisaabResult) => [r.A, r.B, r.C, r.D, r.S, r.E, r.F, r.X, r.G, r.H, r.I] as const;

// ---- list and previous account ----

karigarAccountRoutes.get("/karigars/:id/accounts", async (c) => {
  const db = c.env.DB;
  const karigar = await db.prepare("SELECT id, name FROM karigars WHERE id = ?1").bind(c.req.param("id")).first<{ id: string; name: string }>();
  if (!karigar) return c.json({ error: "not_found", message: "No such karigar" }, 404);
  const rows = (
    await db
      .prepare(`${SELECT} WHERE a.karigar_id = ?1 ORDER BY a.sheet_date DESC, a.created_at DESC, a.id DESC LIMIT 200`)
      .bind(karigar.id)
      .all<Row>()
  ).results;
  const items: HisaabListItem[] = rows.map((r) => ({
    id: r.id,
    sheetDate: r.sheet_date,
    revisionNo: r.revision_no,
    result: { A: r.a_mg, B: r.b_mg, C: r.c_mg, D: r.d_mg, G: r.g_mg, H: r.h_mg, I: r.i_mg },
    voidedAt: r.voided_at,
    createdAt: r.created_at,
  }));
  const latest = rows.find((r) => r.voided_at === null);
  const body: HisaabListResponse = { karigar, items, previousMg: latest?.i_mg ?? 0 };
  return c.json(body);
});

// ---- create ----

karigarAccountRoutes.post("/karigars/:id/accounts", async (c) => {
  const parsed = hisaabSaveSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validation(parsed.error), 400);
  const f = parsed.data;
  const db = c.env.DB;
  const user = c.get("user");
  const karigar = await db.prepare("SELECT id FROM karigars WHERE id = ?1").bind(c.req.param("id")).first<{ id: string }>();
  if (!karigar) return c.json({ error: "not_found", message: "No such karigar" }, 404);
  if (f.sheetDate > c.get("now").toISOString().slice(0, 10) && f.sheetDate > new Date(c.get("now").getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10)) {
    return c.json({ error: "validation", issues: [{ field: "sheetDate", message: "The date cannot be in the future" }] }, 400);
  }

  const id = f.id ?? newId();
  const existing = await loadRow(db, id);
  const replay = classifyReplay(existing, (r) => r.karigar_id === karigar.id && r.revision_no === 1 && r.voided_at === null);
  if (replay.kind === "conflict") return c.json({ error: "id_conflict", message: "This id is already used by a different sheet" }, 409);
  if (replay.kind === "replay") {
    const stored = await detailOf(db, replay.row);
    if (canon(stored) !== canon({ ...f, notes: f.notes ?? null })) return c.json({ error: "id_conflict", message: "This id is already used by a different sheet" }, 409);
    return c.json(stored);
  }

  const calc = compute(f);
  if (!calc.ok) return c.json(calc.body, calc.status);
  const now = c.get("now").toISOString();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO karigar_accounts (id, created_at, created_by, updated_at, updated_by, karigar_id, sheet_date, revision_no, pct_bps, f_override_mg, previous_mg, notes,
             a_mg, b_mg, c_mg, d_mg, s_mg, e_mg, f_mg, x_mg, g_mg, h_mg, i_mg)
           VALUES (?1, ?2, ?3, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)`,
        )
        .bind(id, now, user.id, karigar.id, f.sheetDate, f.pctBps, f.fOverrideMg, f.previousMg, f.notes ?? null, ...resultColumns(calc.result)),
      ...entryStatements(db, id, 1, f, now, user.id),
      auditStatement(db, { actor: user.id, action: "karigar_account_create", entity: "karigar_account", entityId: id, detail: { karigarId: karigar.id, sheetDate: f.sheetDate, I: calc.result.I } }),
    ]);
  } catch (e) {
    if (isUniqueError(e)) return c.json({ error: "id_conflict", message: "This id is already used by a different sheet" }, 409);
    throw e;
  }
  return c.json(await detailOf(db, (await loadRow(db, id))!), 201);
});

// ---- read ----

karigarAccountRoutes.get("/accounts/:id", async (c) => {
  const db = c.env.DB;
  const row = await loadRow(db, c.req.param("id"));
  if (!row) return c.json({ error: "not_found", message: "No such sheet" }, 404);
  const asked = c.req.query("revision");
  if (asked !== undefined && Number(asked) !== row.revision_no) {
    const n = Number(asked);
    const snap = Number.isInteger(n) && n >= 1 && n < row.revision_no
      ? await db.prepare("SELECT snapshot_json FROM record_revisions WHERE entity = 'karigar_account' AND entity_id = ?1 AND revision_no = ?2").bind(row.id, n).first<{ snapshot_json: string }>()
      : null;
    if (!snap) return c.json({ error: "not_found", message: "No such version of this sheet" }, 404);
    return c.json({ ...(JSON.parse(snap.snapshot_json) as HisaabDetail), isEarlierVersion: true });
  }
  return c.json(await detailOf(db, row));
});

// ---- edit ----

karigarAccountRoutes.put("/accounts/:id", async (c) => {
  const parsed = hisaabSaveSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validation(parsed.error), 400);
  const f = parsed.data;
  if (f.expectedRevision === undefined) return c.json({ error: "validation", issues: [{ field: "expectedRevision", message: "Send the version you started from" }] }, 400);
  if (!f.reason || f.reason.length < 3) return c.json({ error: "validation", issues: [{ field: "reason", message: "Say why you are changing this sheet (at least 3 characters)" }] }, 400);
  const db = c.env.DB;
  const user = c.get("user");
  const row = await loadRow(db, c.req.param("id"));
  if (!row) return c.json({ error: "not_found", message: "No such sheet" }, 404);
  if (row.voided_at) return c.json({ error: "voided", message: "A voided sheet cannot be changed" }, 409);
  if (row.revision_no !== f.expectedRevision) return c.json({ error: "stale_revision", message: "This sheet was changed on another screen. Reload it and try again.", revisionNo: row.revision_no }, 409);
  const calc = compute(f);
  if (!calc.ok) return c.json(calc.body, calc.status);

  const previous = await detailOf(db, row);
  const next = row.revision_no + 1;
  const now = c.get("now").toISOString();
  try {
    await db.batch([
      revisionStatement(db, { entity: "karigar_account", entityId: row.id, snapshot: previous, reason: f.reason, actor: user.id }),
      db
        .prepare(
          `UPDATE karigar_accounts SET updated_at = ?2, updated_by = ?3, revision_no = ?4, sheet_date = ?5, pct_bps = ?6, f_override_mg = ?7, previous_mg = ?8, notes = ?9,
             a_mg = ?10, b_mg = ?11, c_mg = ?12, d_mg = ?13, s_mg = ?14, e_mg = ?15, f_mg = ?16, x_mg = ?17, g_mg = ?18, h_mg = ?19, i_mg = ?20
           WHERE id = ?1 AND revision_no = ?21`,
        )
        .bind(row.id, now, user.id, next, f.sheetDate, f.pctBps, f.fOverrideMg, f.previousMg, f.notes ?? null, ...resultColumns(calc.result), row.revision_no),
      ...entryStatements(db, row.id, next, f, now, user.id),
      auditStatement(db, { actor: user.id, action: "karigar_account_update", entity: "karigar_account", entityId: row.id, detail: { revisionNo: next, reason: f.reason, fromI: row.i_mg, toI: calc.result.I } }),
    ]);
  } catch (e) {
    if (isUniqueError(e)) return c.json({ error: "stale_revision", message: "This sheet was changed on another screen. Reload it and try again." }, 409);
    throw e;
  }
  return c.json(await detailOf(db, (await loadRow(db, row.id))!));
});

// ---- void ----

karigarAccountRoutes.post("/accounts/:id/void", async (c) => {
  const parsed = hisaabVoidSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validation(parsed.error), 400);
  const db = c.env.DB;
  const user = c.get("user");
  const row = await loadRow(db, c.req.param("id"));
  if (!row) return c.json({ error: "not_found", message: "No such sheet" }, 404);
  if (row.voided_at) return c.json({ error: "already_voided", message: "This sheet is already voided" }, 409);
  const now = c.get("now").toISOString();
  await db.batch([
    revisionStatement(db, { entity: "karigar_account", entityId: row.id, snapshot: await detailOf(db, row), reason: parsed.data.reason, actor: user.id }),
    db.prepare("UPDATE karigar_accounts SET voided_at = ?2, voided_by = ?3, void_reason = ?4, updated_at = ?2, updated_by = ?3 WHERE id = ?1 AND voided_at IS NULL").bind(row.id, now, user.id, parsed.data.reason),
    auditStatement(db, { actor: user.id, action: "karigar_account_void", entity: "karigar_account", entityId: row.id, detail: { reason: parsed.data.reason } }),
  ]);
  return c.json(await detailOf(db, (await loadRow(db, row.id))!));
});
