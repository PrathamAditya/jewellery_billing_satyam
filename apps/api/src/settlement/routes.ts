import { Hono } from "hono";
import {
  KIND_LABEL,
  MODE_LABEL,
  advanceAllocationsSchema,
  formatMoney,
  newId,
  settlementRemarksSchema,
  MAX_WRITE_OFF_PAISE,
  reverseWriteOffSchema,
  writeOffRequestSchema,
  type WriteOffLine,
  type PaymentKind,
  type PaymentMode,
  type SettlementCreditLine,
  type SettlementLine,
  type SettlementResponse,
} from "@jewellery/shared";
import type { AppEnv } from "../env";
import { auditStatement } from "../db/audit";
import { revisionStatement } from "../db/revisions";
import { readJson, validationBody } from "../http";
import { receivedFor, refundedOf } from "../payments/routes";
import { indiaDate } from "@jewellery/shared";
import { HELD_SQL, balanceDueOn } from "../creditNotes/money";

export const settlementRoutes = new Hono<AppEnv>();

/** Kinds that can pay an invoice from money already held (spec 016 R4). At-sale money is never reused. */
const USABLE_KINDS = ["advance", "opening_advance", "old_gold", "invoice_payment"] as const;

const TYPE_LABEL: Record<PaymentKind, string> = KIND_LABEL;

export async function settlementOf(db: D1Database, invoiceId: string): Promise<SettlementResponse | null> {
  const inv = await db
    .prepare("SELECT id, invoice_no, invoice_date, customer_id, customer_name, payable_paise, voided_at FROM invoices WHERE id = ?1")
    .bind(invoiceId)
    .first<{ id: string; invoice_no: string; invoice_date: string; customer_id: string | null; customer_name: string; payable_paise: number; voided_at: string | null }>();
  if (!inv) return null;
  const rows = (
    await db
      .prepare(
        `SELECT a.id AS allocation_id, a.payment_id, a.amount_paise, p.kind, p.mode, p.reference, p.receipt_no, p.receipt_date, p.source_ogp_id, p.customer_id AS pay_customer_id, p.payer_name,
                p.amount_paise - COALESCE((SELECT SUM(x.amount_paise) FROM payment_allocations x WHERE x.payment_id = p.id AND x.reversed_at IS NULL), 0)
                  - COALESCE((SELECT SUM(r.amount_paise) FROM payment_refunds r WHERE r.payment_id = p.id AND r.reversed_at IS NULL), 0) AS remaining,
                o.receipt_no AS ogp_no,
                ord.order_no AS order_no
         FROM payment_allocations a
         JOIN payments p ON p.id = a.payment_id
         LEFT JOIN old_gold_purchases o ON o.id = p.source_ogp_id
         LEFT JOIN orders ord ON ord.id = p.order_id
         WHERE a.invoice_id = ?1 AND a.reversed_at IS NULL
         ORDER BY p.receipt_date, a.created_at, a.id`,
      )
      .bind(invoiceId)
      .all<{ allocation_id: string; payment_id: string; amount_paise: number; kind: PaymentKind; mode: PaymentMode; reference: string | null; receipt_no: string | null; receipt_date: string; source_ogp_id: string | null; pay_customer_id: string | null; payer_name: string; remaining: number; ogp_no: string | null; order_no: string | null }>()
  ).results;

  const lines: SettlementLine[] = rows.map((r) => ({
    allocationId: r.allocation_id,
    paymentId: r.payment_id,
    date: r.receipt_date,
    mode: MODE_LABEL[r.mode],
    // Old gold used straight on an invoice has no payment receipt (feedback point 2): its own old gold number is the reference.
    reference: r.receipt_no ?? r.ogp_no ?? r.reference ?? "-",
    type: TYPE_LABEL[r.kind],
    kind: r.kind,
    amountPaise: r.amount_paise,
    paymentRemainingPaise: r.remaining,
    receiptNo: r.receipt_no,
    orderNo: r.order_no,
    fromCustomer: r.pay_customer_id !== null && r.pay_customer_id !== inv.customer_id ? r.payer_name : null,
  }));

  // Spec 017 R5: deterministic sentences for advance and old gold lines (not for at-sale or later payments).
  const autoNote: string[] = [];
  for (const r of rows) {
    const pay = r.receipt_no ?? "payment";
    if (r.pay_customer_id !== null && r.pay_customer_id !== inv.customer_id) {
      // Feedback point 9: money of another customer. Said in plain words on the settlement page and the printed back.
      autoNote.push(`Advance ${pay} of ${r.payer_name} used on this invoice: ${formatMoney(r.amount_paise)}. Remaining in ${pay}: ${formatMoney(r.remaining)}.`);
    } else if (r.kind === "old_gold" && !r.receipt_no) {
      autoNote.push(`Old gold ${r.ogp_no ?? ""} adjusted against this invoice: ${formatMoney(r.amount_paise)}.`.replace("  ", " "));
    } else if (r.kind === "old_gold") {
      autoNote.push(`Old gold ${r.ogp_no ?? ""} adjusted through ${pay}: ${formatMoney(r.amount_paise)}. Remaining in ${pay}: ${formatMoney(r.remaining)}.`.replace("  ", " "));
    } else if (r.kind === "advance" || r.kind === "opening_advance") {
      autoNote.push(`Advance ${pay} used: ${formatMoney(r.amount_paise)}. Remaining in ${pay}: ${formatMoney(r.remaining)}.`);
    }
  }

  // Spec 019d R17: credit applied to this bill, and one auto-note sentence each.
  const creditRows = (
    await db
      .prepare(
        `SELECT a.id AS application_id, a.amount_paise, a.created_at, c.id AS note_id, c.cn_no, ${HELD_SQL} AS held
         FROM credit_applications a JOIN credit_notes c ON c.id = a.credit_note_id
         WHERE a.invoice_id = ?1 AND a.reversed_at IS NULL ORDER BY a.created_at, a.id`,
      )
      .bind(invoiceId)
      .all<{ application_id: string; amount_paise: number; created_at: string; note_id: string; cn_no: string; held: number }>()
  ).results;
  const creditLines: SettlementCreditLine[] = creditRows.map((r) => ({
    applicationId: r.application_id,
    creditNoteId: r.note_id,
    creditNoteNo: r.cn_no,
    date: indiaDate(new Date(r.created_at)),
    amountPaise: r.amount_paise,
  }));
  for (const r of creditRows) {
    autoNote.push(`Credit note ${r.cn_no} applied: ${formatMoney(r.amount_paise)}. Credit still held in ${r.cn_no}: ${formatMoney(r.held)}.`);
  }

  const writeOffRows = (
    await db
      .prepare("SELECT id, write_off_date, amount_paise, reason, created_by FROM invoice_writeoffs WHERE invoice_id = ?1 AND reversed_at IS NULL ORDER BY created_at, id")
      .bind(invoiceId)
      .all<{ id: string; write_off_date: string; amount_paise: number; reason: string | null; created_by: string }>()
  ).results;
  const writeOffLines: WriteOffLine[] = writeOffRows.map((r) => ({ id: r.id, date: r.write_off_date, amountPaise: r.amount_paise, reason: r.reason, createdBy: r.created_by }));
  for (const w of writeOffLines) autoNote.push(`Short payment of ${formatMoney(w.amountPaise)} written off${w.reason ? ` (${w.reason})` : ""}.`);

  const received = lines.reduce((s, l) => s + l.amountPaise, 0) + creditLines.reduce((s, l) => s + l.amountPaise, 0) + writeOffLines.reduce((s, l) => s + l.amountPaise, 0);
  const remarks = (await db.prepare("SELECT remarks FROM invoice_settlements WHERE invoice_id = ?1").bind(invoiceId).first<{ remarks: string | null }>())?.remarks ?? null;
  return {
    invoice: { id: inv.id, invoiceNo: inv.invoice_no, invoiceDate: inv.invoice_date, customerId: inv.customer_id, customerName: inv.customer_name, voided: inv.voided_at !== null },
    payablePaise: inv.payable_paise,
    receivedPaise: received,
    balanceDuePaise: Math.max(0, inv.payable_paise - received),
    advanceReference: lines.map((l) => l.receiptNo).filter(Boolean).join(", "),
    autoNote,
    remarks,
    lines,
    creditLines,
    writeOffLines,
  };
}

settlementRoutes.get("/:id/settlement", async (c) => {
  const s = await settlementOf(c.env.DB, c.req.param("id"));
  if (!s) return c.json({ error: "not_found" }, 404);
  return c.json(s);
});

/** Spec 017 R6: remarks are free text, kept with a revision and an audit row. */
settlementRoutes.put("/:id/settlement", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = settlementRemarksSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const inv = await db.prepare("SELECT id FROM invoices WHERE id = ?1").bind(c.req.param("id")).first<{ id: string }>();
  if (!inv) return c.json({ error: "not_found" }, 404);
  const now = new Date().toISOString();
  const old = await db.prepare("SELECT remarks FROM invoice_settlements WHERE invoice_id = ?1").bind(inv.id).first<{ remarks: string | null }>();
  if ((old?.remarks ?? null) === parsed.data.remarks) return c.json(await settlementOf(db, inv.id));
  const statements = [];
  if (old) statements.push(revisionStatement(db, { entity: "settlement", entityId: inv.id, snapshot: old, reason: "remarks changed", actor: user.id }));
  statements.push(
    db
      .prepare(
        `INSERT INTO invoice_settlements (invoice_id, remarks, created_at, created_by, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?3, ?4)
         ON CONFLICT (invoice_id) DO UPDATE SET remarks = excluded.remarks, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      )
      .bind(inv.id, parsed.data.remarks, now, user.id),
    auditStatement(db, { actor: user.id, action: "settlement_remarks", entity: "invoice", entityId: inv.id }),
  );
  await db.batch(statements);
  return c.json(await settlementOf(db, inv.id));
});

/**
 * Spec 017 R7: use money already held (advances, opening advances, old gold, later payments) on this invoice.
 * All-or-nothing: every check runs first, then the allocations are written in one batch.
 */
settlementRoutes.post("/:id/advance-allocations", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = advanceAllocationsSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const inv = await db.prepare("SELECT id, customer_id, payable_paise, voided_at, rate_status FROM invoices WHERE id = ?1").bind(c.req.param("id")).first<{ id: string; customer_id: string | null; payable_paise: number; voided_at: string | null; rate_status: string }>();
  if (!inv) return c.json({ error: "not_found" }, 404);
  if (inv.voided_at) return c.json({ error: "invoice_voided", message: "A voided invoice cannot be paid" }, 409);
  // Spec 019c R6: a sale whose rate is not fixed has no amount due yet.
  if (inv.rate_status === "pending") return c.json({ error: "rate_pending", message: "The rate of this sale is not fixed yet. Fix the rate first." }, 409);

  const due = inv.payable_paise - (await receivedFor(db, inv.id));
  const requested = parsed.data.allocations;
  const total = requested.reduce((s, a) => s + a.amountPaise, 0);
  if (total > due) return c.json({ error: "exceeds_due", message: `The invoice only owes ₹${(due / 100).toFixed(2)}`, dueAmountPaise: due }, 409);

  const perPayment = new Map<string, number>();
  for (const a of requested) perPayment.set(a.paymentId, (perPayment.get(a.paymentId) ?? 0) + a.amountPaise);
  if (perPayment.size !== requested.length) return c.json({ error: "validation", message: "Each advance can be listed once" }, 400);

  const fromOthers: { paymentId: string; customerId: string }[] = [];
  for (const [paymentId, amount] of perPayment) {
    const p = await db.prepare("SELECT customer_id, kind, voided_at, amount_paise FROM payments WHERE id = ?1").bind(paymentId).first<{ customer_id: string | null; kind: string; voided_at: string | null; amount_paise: number }>();
    if (!p) return c.json({ error: "payment_not_found", message: "One of the advances does not exist" }, 400);
    if (p.customer_id !== inv.customer_id) {
      // Feedback point 9: using another customer's advance is allowed only when asked for on purpose, by someone who may do it,
      // and only between two saved customers, so both ledgers can show it.
      if (!parsed.data.allowOtherCustomer) return c.json({ error: "customer_mismatch", message: "That advance belongs to another customer" }, 400);
      if (!user.permissions.includes("payments.void")) return c.json({ error: "forbidden", message: "Only the owner can use another customer's advance", permission: "payments.void" }, 403);
      if (!inv.customer_id || !p.customer_id) return c.json({ error: "customer_required", message: "Both the invoice and the advance need a saved customer" }, 400);
      fromOthers.push({ paymentId, customerId: p.customer_id });
    }
    if (p.voided_at) return c.json({ error: "payment_voided", message: "That advance is voided" }, 409);
    if (!(USABLE_KINDS as readonly string[]).includes(p.kind)) return c.json({ error: "kind_not_usable", message: `${KIND_LABEL[p.kind as PaymentKind] ?? p.kind} money cannot be used on an invoice` }, 400);
    const remaining = p.amount_paise - (await db.prepare("SELECT COALESCE(SUM(amount_paise),0) AS n FROM payment_allocations WHERE payment_id = ?1 AND reversed_at IS NULL").bind(paymentId).first<{ n: number }>())!.n - (await refundedOf(db, paymentId));
    if (amount > remaining) {
      return c.json({ error: "exceeds_remaining", message: `Only ${formatMoney(remaining)} is left on that advance`, remainingPaise: remaining }, 409);
    }
  }

  const now = new Date().toISOString();
  try {
    await db.batch([
      ...requested.map((a) =>
        db
          .prepare("INSERT INTO payment_allocations (id, payment_id, invoice_id, opening_balance_id, amount_paise, created_at, created_by) VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6)")
          .bind(newId(), a.paymentId, inv.id, a.amountPaise, now, user.id),
      ),
      auditStatement(db, { actor: user.id, action: "advance_applied", entity: "invoice", entityId: inv.id, detail: { totalPaise: total, payments: requested.length, ...(fromOthers.length ? { fromOtherCustomers: fromOthers } : {}) } }),
    ]);
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    if (/exceeds_due/.test(m)) return c.json({ error: "exceeds_due", message: "The invoice would be paid more than it owes." }, 409);
    if (/exceeds_payment/.test(m)) return c.json({ error: "exceeds_remaining", message: "An advance would be used for more than it holds." }, 409);
    throw e;
  }
  return c.json(await settlementOf(db, inv.id));
});


/**
 * Feedback 5 Dec 2026: write off a short payment as a loss. `POST /api/invoices/:id/writeoffs`.
 * The amount is at most the balance due and at most MAX_WRITE_OFF_PAISE; it counts as settled money, so the balance
 * becomes nil. It is the shop's own loss, not a GST adjustment (a real discount after sale is a credit note).
 * Same client id and same content returns the first result (safe retry).
 */
settlementRoutes.post("/:id/writeoffs", async (c) => {
  const parsed = writeOffRequestSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const db = c.env.DB;
  const user = c.get("user");
  const inv = await db.prepare("SELECT id, invoice_no, voided_at, rate_status FROM invoices WHERE id = ?1").bind(c.req.param("id")).first<{ id: string; invoice_no: string; voided_at: string | null; rate_status: string }>();
  if (!inv) return c.json({ error: "not_found" }, 404);
  const b = parsed.data;
  if (b.id) {
    const earlier = await db.prepare("SELECT id, invoice_id, amount_paise, reason FROM invoice_writeoffs WHERE id = ?1").bind(b.id).first<{ id: string; invoice_id: string; amount_paise: number; reason: string | null }>();
    if (earlier) {
      if (earlier.invoice_id === inv.id && earlier.amount_paise === b.amountPaise) return c.json({ id: earlier.id, amountPaise: earlier.amount_paise, balanceDuePaise: await balanceDueOn(db, inv.id) });
      return c.json({ error: "id_conflict", message: "This id is already used by a different write-off" }, 409);
    }
  }
  if (inv.voided_at) return c.json({ error: "voided", message: "This invoice is void" }, 409);
  if (inv.rate_status !== "fixed") return c.json({ error: "rate_pending", message: "Fix the rate of this sale first" }, 409);
  const due = await balanceDueOn(db, inv.id);
  if (due <= 0) return c.json({ error: "nothing_due", message: "Nothing is due on this invoice" }, 409);
  if (b.amountPaise > due) return c.json({ error: "exceeds_due", message: `The write-off is more than the balance due (${formatMoney(due)})`, balanceDuePaise: due }, 400);
  if (b.amountPaise > MAX_WRITE_OFF_PAISE) return c.json({ error: "too_large", message: `A write-off can be at most ${formatMoney(MAX_WRITE_OFF_PAISE)}. For a larger reduction issue a credit note.` }, 400);
  const today = indiaDate(c.get("now"));
  const date = b.date ?? today;
  if (date > today) return c.json({ error: "future_date", message: "A write-off cannot be dated in the future" }, 400);
  const id = b.id ?? newId();
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO invoice_writeoffs (id, invoice_id, amount_paise, reason, write_off_date, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)").bind(id, inv.id, b.amountPaise, b.reason, date, now, user.id),
    auditStatement(db, { actor: user.id, action: "invoice_writeoff", entity: "invoice", entityId: inv.id, detail: { writeOffId: id, amountPaise: b.amountPaise, reason: b.reason } }),
  ]);
  return c.json({ id, amountPaise: b.amountPaise, balanceDuePaise: due - b.amountPaise }, 201);
});

/** Undo a write-off: the amount is due again. Kept in the records with who reversed it and why. */
settlementRoutes.post("/:id/writeoffs/:writeOffId/reverse", async (c) => {
  const parsed = reverseWriteOffSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const db = c.env.DB;
  const user = c.get("user");
  const w = await db.prepare("SELECT id, invoice_id, amount_paise, reversed_at FROM invoice_writeoffs WHERE id = ?1 AND invoice_id = ?2").bind(c.req.param("writeOffId"), c.req.param("id")).first<{ id: string; invoice_id: string; amount_paise: number; reversed_at: string | null }>();
  if (!w) return c.json({ error: "not_found" }, 404);
  if (w.reversed_at) return c.json({ error: "already_reversed", message: "This write-off was already reversed" }, 409);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE invoice_writeoffs SET reversed_at = ?2, reversed_by = ?3, reverse_reason = ?4 WHERE id = ?1").bind(w.id, now, user.id, parsed.data.reason),
    auditStatement(db, { actor: user.id, action: "invoice_writeoff_reverse", entity: "invoice", entityId: w.invoice_id, detail: { writeOffId: w.id, amountPaise: w.amount_paise, reason: parsed.data.reason } }),
  ]);
  return c.json({ id: w.id, balanceDuePaise: await balanceDueOn(db, w.invoice_id) });
});
