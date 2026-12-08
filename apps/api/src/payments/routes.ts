import { Hono } from "hono";
import { financialYearOf } from "@jewellery/calc";
import {
  MAX_PAYMENT_PAISE,
  indiaDate,
  maskAadhaar,
  newId,
  nameSearchKey,
  paymentRemarksSchema,
  refundRequestSchema,
  paymentRequestSchema,
  reverseAllocationSchema,
  voidPaymentSchema,
  chequeMoveSchema,
  type ChequeEventResponse,
  type ChequePendingResponse,
  type ChequeResponse,
  type ChequeStatus,
  type PaymentAllocationResponse,
  type PaymentKind,
  type PaymentListResponse,
  type PaymentMode,
  type PaymentRequest,
  type PaymentResponse,
  type PaymentSaveResponse,
  type PaymentSummary,
  type PaymentWarning,
} from "@jewellery/shared";
import type { AppEnv } from "../env";
import { auditStatement } from "../db/audit";
import { classifyReplay } from "../db/idempotency";
import { printedNumberSql, printedNumberValues } from "../db/numbering";
import { revisionStatement } from "../db/revisions";
import { readJson, validationBody } from "../http";
import { settingsSnapshot } from "../settings/routes";
import { settledOn } from "../creditNotes/money";

export const paymentRoutes = new Hono<AppEnv>();
export const allocationRoutes = new Hono<AppEnv>();

const PAGE_SIZE = 20;

type DbPayment = {
  header_json: string | null;
  id: string;
  created_at: string;
  created_by: string;
  kind: PaymentKind;
  receipt_no: string | null;
  receipt_date: string;
  customer_id: string | null;
  payer_name: string;
  payer_mobile: string | null;
  payer_pan: string | null;
  payer_address: string | null;
  mode: PaymentMode;
  reference: string | null;
  amount_paise: number;
  remarks: string | null;
  input_json: string;
  advance_summary_json: string | null;
  voided_at: string | null;
  void_reason: string | null;
  /** Spec 019b C8: cheque details (null for other modes). */
  cheque_bank: string | null;
  cheque_date: string | null;
  cheque_drawer: string | null;
  /** Feedback point 3: set on the further payment rows of a receipt that has several modes. NULL on an ordinary payment and on the lead row. */
  lead_payment_id: string | null;
};

type DbAllocation = {
  id: string;
  invoice_id: string | null;
  invoice_no: string | null;
  amount_paise: number;
  reversed_at: string | null;
};

/** Spec 019b: one row of a cheque's history. Append-only (the table has triggers). */
type DbChequeEvent = { status: ChequeStatus; at: string; actor: string; reason: string | null };

const isUniqueError = (e: unknown) => e instanceof Error && /UNIQUE constraint failed/i.test(e.message);
const guardCodeRefund = (e: unknown) => (e instanceof Error && /exceeds_payment/.test(e.message) ? "exceeds_payment" : null);
void guardCodeRefund;
/** A guard in the database (migration 0013) refused the allocation. */
const guardCode = (e: unknown): "exceeds_due" | "exceeds_payment" | null => {
  const m = e instanceof Error ? e.message : "";
  if (/exceeds_due/.test(m)) return "exceeds_due";
  if (/exceeds_payment/.test(m)) return "exceeds_payment";
  return null;
};

async function allocationsOf(db: D1Database, paymentId: string): Promise<DbAllocation[]> {
  return (
    await db
      .prepare(
        `SELECT a.id, a.invoice_id, i.invoice_no, a.amount_paise, a.reversed_at
         FROM payment_allocations a LEFT JOIN invoices i ON i.id = a.invoice_id
         WHERE a.payment_id = ?1 ORDER BY a.created_at, a.id`,
      )
      .bind(paymentId)
      .all<DbAllocation>()
  ).results;
}

/** Spec 019b: the cheque history in the order it happened (oldest first). The last row is the current status. */
async function chequeEventsOf(db: D1Database, paymentId: string): Promise<DbChequeEvent[]> {
  return (await db.prepare("SELECT status, at, actor, reason FROM cheque_events WHERE payment_id = ?1 ORDER BY at, rowid").bind(paymentId).all<DbChequeEvent>()).results;
}

const allocatedNow = (allocs: { amount_paise: number; reversed_at: string | null }[]) =>
  allocs.filter((a) => !a.reversed_at).reduce((s, a) => s + a.amount_paise, 0);

/** Money handed back on refunds that are still live (spec 016 R8). */
export async function refundedOf(db: D1Database, paymentId: string): Promise<number> {
  const row = await db.prepare("SELECT COALESCE(SUM(amount_paise), 0) AS n FROM payment_refunds WHERE payment_id = ?1 AND reversed_at IS NULL").bind(paymentId).first<{ n: number }>();
  return row?.n ?? 0;
}

/** Money received for an invoice: its live allocations (spec 015 M4) and live credit applications (spec 019d R16). */
export async function receivedFor(db: D1Database, invoiceId: string): Promise<number> {
  return settledOn(db, invoiceId);
}

/** Remaining money of a customer across live payments (their advance held, spec 015 M5). */
export async function advanceHeld(db: D1Database, customerId: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(p.amount_paise - COALESCE((SELECT SUM(a.amount_paise) FROM payment_allocations a WHERE a.payment_id = p.id AND a.reversed_at IS NULL), 0) - COALESCE((SELECT SUM(r.amount_paise) FROM payment_refunds r WHERE r.payment_id = p.id AND r.reversed_at IS NULL), 0)), 0) AS n
       FROM payments p WHERE p.customer_id = ?1 AND p.voided_at IS NULL`,
    )
    .bind(customerId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Open items of a customer, oldest first (FIFO, spec 015 R3): invoices and opening receivables (spec 019). */
export async function openItems(db: D1Database, customerId: string) {
  const rows = (
    await db
      .prepare(
        `SELECT 'invoice' AS src, i.id, i.invoice_no AS label, i.invoice_date AS d, i.created_at AS c,
                i.payable_paise - COALESCE((SELECT SUM(a.amount_paise) FROM payment_allocations a WHERE a.invoice_id = i.id AND a.reversed_at IS NULL), 0)
                  - COALESCE((SELECT SUM(x.amount_paise) FROM credit_applications x WHERE x.invoice_id = i.id AND x.reversed_at IS NULL), 0)
                  - COALESCE((SELECT SUM(w.amount_paise) FROM invoice_writeoffs w WHERE w.invoice_id = i.id AND w.reversed_at IS NULL), 0) AS due
         FROM invoices i WHERE i.customer_id = ?1 AND i.voided_at IS NULL AND i.rate_status = 'fixed'
         UNION ALL
         SELECT 'opening' AS src, o.id, COALESCE(o.reference, 'Opening balance') AS label, o.as_of_date AS d, o.created_at AS c,
                o.amount_paise - COALESCE((SELECT SUM(a.amount_paise) FROM payment_allocations a WHERE a.opening_balance_id = o.id AND a.reversed_at IS NULL), 0) AS due
         FROM opening_balances o WHERE o.customer_id = ?1 AND o.voided_at IS NULL`,
      )
      .bind(customerId)
      .all<{ src: "invoice" | "opening"; id: string; label: string; d: string; c: string; due: number }>()
  ).results;
  return rows.filter((r) => r.due > 0).sort((x, y) => x.d.localeCompare(y.d) || x.c.localeCompare(y.c) || x.id.localeCompare(y.id));
}

function toResponse(p: DbPayment, allocs: DbAllocation[], refunded = 0, events: DbChequeEvent[] = []): PaymentResponse {
  const allocated = allocatedNow(allocs) + refunded;
  // Spec 019b C1: the status is the last event. A cheque always has at least its 'received' event.
  const cheque: ChequeResponse | null =
    p.mode === "cheque"
      ? {
          bank: p.cheque_bank,
          date: p.cheque_date,
          drawer: p.cheque_drawer,
          status: events.at(-1)?.status ?? "received",
          events: events.map<ChequeEventResponse>((e) => ({ status: e.status, at: e.at, by: e.actor, reason: e.reason })),
        }
      : null;
  return {
    id: p.id,
    kind: p.kind,
    receiptNo: p.receipt_no,
    receiptDate: p.receipt_date,
    customerId: p.customer_id,
    payer: { name: p.payer_name, mobile: p.payer_mobile, pan: p.payer_pan, address: p.payer_address },
    mode: p.mode,
    reference: p.reference,
    amountPaise: p.amount_paise,
    // A voided payment has no money left on it (its allocations are reversed).
    remainingPaise: p.voided_at ? 0 : p.amount_paise - allocated,
    remarks: p.remarks,
    voided: p.voided_at !== null,
    voidReason: p.void_reason,
    allocations: allocs.map<PaymentAllocationResponse>((a) => ({
      id: a.id,
      invoiceId: a.invoice_id,
      invoiceNo: a.invoice_no,
      amountPaise: a.amount_paise,
      reversed: a.reversed_at !== null,
      reversedAt: a.reversed_at,
    })),
    advanceSummary: p.advance_summary_json ? (JSON.parse(p.advance_summary_json) as PaymentResponse["advanceSummary"]) : null,
    cheque,
    modeLines: [{ id: p.id, mode: p.mode, reference: p.reference, amountPaise: p.amount_paise, remainingPaise: p.voided_at ? 0 : p.amount_paise - allocated, voided: p.voided_at !== null, cheque }],
    header: p.header_json ? (JSON.parse(p.header_json) as Record<string, unknown>) : null,
    createdAt: p.created_at,
    createdBy: p.created_by,
  };
}

async function loadPayment(db: D1Database, id: string) {
  const row = await db.prepare("SELECT * FROM payments WHERE id = ?1").bind(id).first<DbPayment>();
  if (!row) return null;
  return { row, allocs: await allocationsOf(db, id), refunded: await refundedOf(db, id), events: await chequeEventsOf(db, id) };
}

/**
 * Feedback point 3: a receipt with several modes is several payment rows (the lead and the rows that point at it).
 * Every row of the receipt, lead first, in the order the modes were typed. Any one of their ids finds the whole receipt.
 */
async function receiptRows(db: D1Database, anyId: string): Promise<DbPayment[]> {
  const row = await db.prepare("SELECT id, lead_payment_id FROM payments WHERE id = ?1").bind(anyId).first<{ id: string; lead_payment_id: string | null }>();
  if (!row) return [];
  const leadId = row.lead_payment_id ?? row.id;
  return (await db.prepare("SELECT * FROM payments WHERE id = ?1 OR lead_payment_id = ?1 ORDER BY CASE WHEN id = ?1 THEN 0 ELSE 1 END, rowid").bind(leadId).all<DbPayment>()).results;
}

/** One answer for the whole receipt: totals over its modes, the first mode's details, and every mode in `modeLines`. */
function aggregate(parts: PaymentResponse[]): PaymentResponse {
  const lead = parts[0]!;
  if (parts.length === 1) return lead;
  return {
    ...lead,
    amountPaise: parts.reduce((n, x) => n + x.amountPaise, 0),
    remainingPaise: parts.reduce((n, x) => n + x.remainingPaise, 0),
    // A receipt counts as voided only when every one of its modes is (one bounced cheque does not void the cash that came with it).
    voided: parts.every((x) => x.voided),
    allocations: parts.flatMap((x) => x.allocations),
    modeLines: parts.flatMap((x) => x.modeLines),
  };
}

/** Combined remaining balance due across all live (non-reversed, non-voided, fixed-rate) invoices paid by this receipt, or null if none. */
async function invoiceBalanceDueOf(db: D1Database, parts: PaymentResponse[]): Promise<number | null> {
  const invoiceIds = [...new Set(parts.flatMap((p) => p.allocations).filter((a) => !a.reversed && a.invoiceId).map((a) => a.invoiceId!))];
  if (invoiceIds.length === 0) return null;
  let totalDue = 0;
  let counted = 0;
  for (const invId of invoiceIds) {
    const iv = await db
      .prepare("SELECT payable_paise, voided_at, rate_status FROM invoices WHERE id = ?1")
      .bind(invId)
      .first<{ payable_paise: number; voided_at: string | null; rate_status: string }>();
    if (!iv || iv.voided_at || (iv.rate_status ?? "fixed") !== "fixed") continue;
    counted++;
    totalDue += Math.max(0, iv.payable_paise - (await receivedFor(db, invId)));
  }
  return counted > 0 ? totalDue : null;
}

/** The receipt that payment `anyId` belongs to, as the API answers for it. */
async function respond(db: D1Database, anyId: string): Promise<PaymentResponse | null> {
  const rows = await receiptRows(db, anyId);
  if (rows.length === 0) return null;
  const parts: PaymentResponse[] = [];
  for (const r of rows) parts.push(toResponse(r, await allocationsOf(db, r.id), await refundedOf(db, r.id), await chequeEventsOf(db, r.id)));
  const out = aggregate(parts);
  out.invoiceBalanceDuePaise = await invoiceBalanceDueOf(db, parts);
  const lead = rows[0]!;
  if (lead.customer_id) {
    const cust = await db.prepare("SELECT customer_no, aadhaar FROM customers WHERE id = ?1").bind(lead.customer_id).first<{ customer_no: string; aadhaar: string | null }>();
    if (cust) {
      out.customerNo = cust.customer_no;
      if (cust.aadhaar) out.payer.aadhaar = maskAadhaar(cust.aadhaar);
    }
  }
  const orderRow = await db.prepare("SELECT o.order_no FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.id = ?1").bind(lead.id).first<{ order_no: string }>();
  if (orderRow) out.orderNo = orderRow.order_no;
  return out;
}

/** The payment as it was asked for. A safe retry with the same id and content returns the first result (R4). */
const canonical = (b: PaymentRequest) =>
  JSON.stringify({
    date: b.date,
    customerId: b.customerId ?? null,
    mode: b.mode,
    reference: b.reference ?? null,
    amountPaise: b.amountPaise,
    purpose: b.purpose,
    oldReference: b.oldReference ?? null,
    orderId: b.orderId ?? null,
    // Added only when true, so an ordinary receipt is stored exactly as before.
    ...(b.noOrder ? { noOrder: true } : {}),
    invoiceId: b.invoiceId ?? null,
    allocation: b.allocation,
    remarks: b.remarks ?? null,
    chequeBank: b.chequeBank ?? null,
    chequeDate: b.chequeDate ?? null,
    chequeDrawer: b.chequeDrawer ?? null,
    // Added only when there are more modes, so an ordinary receipt is stored exactly as before.
    ...(b.extraModes.length ? { extraModes: b.extraModes.map((m) => ({ mode: m.mode, reference: m.reference ?? null, amountPaise: m.amountPaise, chequeBank: m.chequeBank ?? null, chequeDate: m.chequeDate ?? null, chequeDrawer: m.chequeDrawer ?? null })) } : {}),
  });

type Plan = { kind: PaymentKind; allocations: { invoiceId?: string; openingBalanceId?: string; amountPaise: number }[]; customerId: string | null; payer: { name: string; mobile: string | null; pan: string | null; address: string | null }; orderId: string | null; /** Spec 019c R5: the pending sale this money is held against. */ pendingInvoiceId?: string };

/** Works out who is paid and which invoices are paid, or says why not (R2 to R4). */
async function plan(db: D1Database, b: PaymentRequest): Promise<{ ok: true; plan: Plan } | { ok: false; status: 400 | 409; body: unknown }> {
  if (b.purpose === "at_sale") {
    if (!b.invoiceId) return { ok: false, status: 400, body: { error: "validation", issues: [{ field: "invoiceId", message: "Choose the invoice" }] } };
    const inv = await db
      .prepare("SELECT id, customer_id, customer_name, customer_mobile, customer_pan, customer_address, payable_paise, voided_at, rate_status FROM invoices WHERE id = ?1")
      .bind(b.invoiceId)
      .first<{ id: string; customer_id: string | null; customer_name: string; customer_mobile: string | null; customer_pan: string | null; customer_address: string | null; payable_paise: number; voided_at: string | null; rate_status: string }>();
    if (!inv) return { ok: false, status: 400, body: { error: "invoice_not_found", message: "That invoice does not exist" } };
    if (inv.voided_at) return { ok: false, status: 409, body: { error: "invoice_voided", message: "That invoice is voided" } };
    if (inv.rate_status === "pending") return { ok: false, status: 409, body: { error: "rate_pending", message: "The rate of that sale is not fixed yet. Take the money as a payment on the sale, then fix the rate." } };
    if (b.customerId && b.customerId !== inv.customer_id) return { ok: false, status: 400, body: { error: "customer_mismatch", message: "That invoice belongs to another customer" } };
    const due = inv.payable_paise - (await receivedFor(db, inv.id));
    if (b.amountPaise > due) return { ok: false, status: 409, body: { error: "exceeds_due", message: `The invoice only owes ₹${(due / 100).toFixed(2)}`, dueAmountPaise: due } };
    return {
      ok: true,
      plan: {
        kind: "at_sale",
        orderId: null,
        customerId: inv.customer_id,
        payer: { name: inv.customer_name, mobile: inv.customer_mobile, pan: inv.customer_pan, address: inv.customer_address },
        allocations: [{ invoiceId: inv.id, amountPaise: b.amountPaise }],
      },
    };
  }

  if (b.purpose === "pending_sale") {
    // Spec 019c R5: money paid before the rate is fixed. It is the sale customer's advance, linked to the sale.
    if (!b.invoiceId) return { ok: false, status: 400, body: { error: "validation", issues: [{ field: "invoiceId", message: "Choose the sale" }] } };
    const sale = await db.prepare("SELECT customer_id, voided_at, rate_status FROM invoices WHERE id = ?1").bind(b.invoiceId).first<{ customer_id: string | null; voided_at: string | null; rate_status: string }>();
    if (!sale) return { ok: false, status: 400, body: { error: "invoice_not_found", message: "That sale does not exist" } };
    if (sale.voided_at) return { ok: false, status: 409, body: { error: "invoice_voided", message: "That sale is voided" } };
    if (sale.rate_status !== "pending") return { ok: false, status: 409, body: { error: "not_pending", message: "The rate of that sale is already fixed. Take the payment against the invoice instead." } };
    if (!sale.customer_id) return { ok: false, status: 400, body: { error: "customer_required", message: "That sale has no customer" } };
    if (b.customerId && b.customerId !== sale.customer_id) return { ok: false, status: 400, body: { error: "customer_mismatch", message: "That sale belongs to another customer" } };
    const c = await db.prepare("SELECT id, name, mobile, pan, address, voided_at FROM customers WHERE id = ?1").bind(sale.customer_id).first<{ id: string; name: string; mobile: string | null; pan: string | null; address: string | null; voided_at: string | null }>();
    if (!c) return { ok: false, status: 400, body: { error: "customer_not_found", message: "That customer does not exist" } };
    return { ok: true, plan: { kind: "advance", customerId: c.id, payer: { name: c.name, mobile: c.mobile, pan: c.pan, address: c.address }, allocations: [], orderId: null, pendingInvoiceId: b.invoiceId } };
  }

  if (!b.customerId && b.purpose === "against_invoices" && b.invoiceId) {
    // Later payment on a walk-in invoice (no saved customer): pay that invoice directly up to what it owes.
    const inv = await db
      .prepare("SELECT id, customer_id, customer_name, customer_mobile, customer_pan, customer_address, payable_paise, voided_at, rate_status FROM invoices WHERE id = ?1")
      .bind(b.invoiceId)
      .first<{ id: string; customer_id: string | null; customer_name: string; customer_mobile: string | null; customer_pan: string | null; customer_address: string | null; payable_paise: number; voided_at: string | null; rate_status: string }>();
    if (!inv) return { ok: false, status: 400, body: { error: "invoice_not_found", message: "That invoice does not exist" } };
    if (inv.voided_at) return { ok: false, status: 409, body: { error: "invoice_voided", message: "That invoice is voided" } };
    if ((inv.rate_status ?? "fixed") === "pending") return { ok: false, status: 409, body: { error: "rate_pending", message: "The rate of that sale is not fixed yet." } };
    const due = inv.payable_paise - (await receivedFor(db, inv.id));
    if (b.amountPaise > due) return { ok: false, status: 409, body: { error: "exceeds_due", message: `The invoice only owes ₹${(due / 100).toFixed(2)}`, dueAmountPaise: due } };
    return {
      ok: true,
      plan: {
        kind: "invoice_payment",
        orderId: null,
        customerId: inv.customer_id,
        payer: { name: inv.customer_name, mobile: inv.customer_mobile, pan: inv.customer_pan, address: inv.customer_address },
        allocations: [{ invoiceId: inv.id, amountPaise: b.amountPaise }],
      },
    };
  }
  if (!b.customerId) return { ok: false, status: 400, body: { error: "validation", issues: [{ field: "customerId", message: "Choose the customer" }] } };
  const cust = await db.prepare("SELECT id, name, mobile, pan, address, voided_at FROM customers WHERE id = ?1").bind(b.customerId).first<{ id: string; name: string; mobile: string | null; pan: string | null; address: string | null; voided_at: string | null }>();
  if (!cust) return { ok: false, status: 400, body: { error: "customer_not_found", message: "That customer does not exist" } };
  if (cust.voided_at) return { ok: false, status: 409, body: { error: "customer_voided", message: "That customer is voided" } };
  const payer = { name: cust.name, mobile: cust.mobile, pan: cust.pan, address: cust.address };

  // Spec 016 R5: an advance may belong to an order. The order must be open and belong to this customer.
  let orderId: string | null = null;
  if (b.orderId) {
    const order = await db.prepare("SELECT customer_id, status FROM orders WHERE id = ?1").bind(b.orderId).first<{ customer_id: string; status: string }>();
    if (!order) return { ok: false, status: 400, body: { error: "order_not_found", message: "That order does not exist" } };
    if (order.customer_id !== cust.id) return { ok: false, status: 400, body: { error: "order_customer_mismatch", message: "That order belongs to another customer" } };
    if (order.status !== "open") return { ok: false, status: 409, body: { error: "order_not_open", message: "That order is closed or cancelled. Take the advance on a new order." } };
    orderId = b.orderId;
  }
  if (b.purpose === "opening_advance") return { ok: true, plan: { kind: "opening_advance", customerId: cust.id, payer, allocations: [], orderId } };
  if (b.purpose === "advance") return { ok: true, plan: { kind: "advance", customerId: cust.id, payer, allocations: [], orderId } };

  // against_invoices: oldest first, from invoices and opening balances alike
  const open = await openItems(db, cust.id);
  if (b.allocation === "auto") {
    let left = b.amountPaise;
    const allocations: Plan["allocations"] = [];
    for (const item of open) {
      if (left <= 0) break;
      const take = Math.min(left, item.due);
      allocations.push(item.src === "invoice" ? { invoiceId: item.id, amountPaise: take } : { openingBalanceId: item.id, amountPaise: take });
      left -= take;
    }
    return { ok: true, plan: { kind: "invoice_payment", customerId: cust.id, payer, allocations, orderId: null } };
  }

  const seen = new Set<string>();
  const total = b.allocation.reduce((s, x) => s + x.amountPaise, 0);
  if (total > b.amountPaise) return { ok: false, status: 400, body: { error: "allocation_exceeds_amount", message: "The amounts allocated add up to more than the payment" } };
  for (const x of b.allocation) {
    const key = x.invoiceId ?? x.openingBalanceId!;
    if (seen.has(key)) return { ok: false, status: 400, body: { error: "validation", message: "Each invoice or balance can be listed once" } };
    seen.add(key);
    const match = open.find((o) => o.id === key);
    if (match) {
      if (x.amountPaise > match.due) return { ok: false, status: 409, body: { error: "exceeds_due", message: `${match.label} only owes ₹${(match.due / 100).toFixed(2)}`, dueAmountPaise: match.due } };
      continue;
    }
    if (x.openingBalanceId) {
      const ob = await db.prepare("SELECT customer_id, voided_at FROM opening_balances WHERE id = ?1").bind(x.openingBalanceId).first<{ customer_id: string; voided_at: string | null }>();
      if (!ob) return { ok: false, status: 400, body: { error: "not_found", message: "That opening balance does not exist" } };
      if (ob.customer_id !== cust.id) return { ok: false, status: 400, body: { error: "customer_mismatch", message: "That balance belongs to another customer" } };
      if (ob.voided_at) return { ok: false, status: 409, body: { error: "voided", message: "That opening balance is voided" } };
      return { ok: false, status: 409, body: { error: "exceeds_due", message: "That balance is already paid" } };
    }
    const exists = await db.prepare("SELECT customer_id, voided_at, rate_status FROM invoices WHERE id = ?1").bind(x.invoiceId!).first<{ customer_id: string | null; voided_at: string | null; rate_status: string }>();
    if (!exists) return { ok: false, status: 400, body: { error: "invoice_not_found", message: "That invoice does not exist" } };
    if (exists.voided_at) return { ok: false, status: 409, body: { error: "invoice_voided", message: "That invoice is voided" } };
    if (exists.rate_status === "pending") return { ok: false, status: 409, body: { error: "rate_pending", message: "The rate of that sale is not fixed yet." } };
    if (exists.customer_id !== cust.id) return { ok: false, status: 400, body: { error: "customer_mismatch", message: "That invoice belongs to another customer" } };
    return { ok: false, status: 409, body: { error: "exceeds_due", message: "That invoice is already paid" } };
  }
  return { ok: true, plan: { kind: "invoice_payment", customerId: cust.id, payer, allocations: b.allocation.map((x) => (x.invoiceId ? { invoiceId: x.invoiceId, amountPaise: x.amountPaise } : { openingBalanceId: x.openingBalanceId!, amountPaise: x.amountPaise })), orderId: null } };
}

// ---- create (R2, R5, R6) ----
paymentRoutes.post("/", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = paymentRequestSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const b = parsed.data;
  if ((b.purpose === "advance" || b.purpose === "opening_advance") && !user.permissions.includes("advances.create")) {
    return c.json({ error: "forbidden", message: "You do not have permission to take advances", permission: "advances.create" }, 403);
  }
  const today = indiaDate(c.get("now"));
  if (b.date > today) return c.json({ error: "future_date", message: "A payment cannot be dated in the future" }, 400);

  const id = b.id ?? newId();
  const replay = classifyReplay(await db.prepare("SELECT * FROM payments WHERE id = ?1").bind(id).first<DbPayment>(), (row) => row.input_json === canonical(b));
  if (replay.kind === "conflict") return c.json({ error: "id_conflict", message: "This id is already used by a different payment" }, 409);
  if (replay.kind === "replay") return c.json<PaymentSaveResponse>({ payment: (await respond(db, id))!, warnings: [] });

  // Feedback point 3: the receipt's modes. The main fields are the first mode; `extraModes` are the others. The money is planned on the total.
  const modeLines = [
    { mode: b.mode, reference: b.purpose === "opening_advance" ? (b.oldReference ?? b.reference ?? null) : (b.reference ?? null), amountPaise: b.amountPaise, chequeBank: b.chequeBank ?? null, chequeDate: b.chequeDate ?? null, chequeDrawer: b.chequeDrawer ?? null },
    ...b.extraModes.map((m) => ({ mode: m.mode, reference: m.reference ?? null, amountPaise: m.amountPaise, chequeBank: m.chequeBank ?? null, chequeDate: m.chequeDate ?? null, chequeDrawer: m.chequeDrawer ?? null })),
  ];
  const totalPaise = modeLines.reduce((n, m) => n + m.amountPaise, 0);
  if (totalPaise > MAX_PAYMENT_PAISE) return c.json({ error: "validation", issues: [{ field: "amountPaise", message: "The total of all modes is too large" }] }, 400);

  const planned = await plan(db, { ...b, amountPaise: totalPaise });
  if (!planned.ok) return c.json(planned.body, planned.status);
  const pl = planned.plan;

  // Spec 016b R5: an advance with no order of its own opens a new order in the same atomic batch, so a failed save uses no number.
  const autoOrderId = b.purpose === "advance" && !pl.orderId && !b.noOrder && pl.customerId ? newId() : null;
  if (autoOrderId) pl.orderId = autoOrderId;

  const allocated = pl.allocations.reduce((s, a) => s + a.amountPaise, 0);
  // Spec 016 R3: opening advances from old booklets are not new receipts, so they get no PAY- number.
  const numbered = pl.kind !== "at_sale" && pl.kind !== "opening_advance";
  const fy = numbered ? financialYearOf(b.date) : "";
  const previous = pl.customerId && pl.kind !== "at_sale" ? await advanceHeld(db, pl.customerId) : 0;
  const thisRemaining = totalPaise - allocated;
  const advanceSummary =
    pl.kind === "at_sale" ? null : { previousRemainingPaise: previous, thisRemainingPaise: thisRemaining, totalAvailablePaise: previous + thisRemaining };

  const settings = await settingsSnapshot(db);
  const warnings: PaymentWarning[] = [];
  // The cash limit is about the cash handed over on this receipt, whichever mode it is typed on.
  const cashPaise = modeLines.filter((m) => m.mode === "cash").reduce((n, m) => n + m.amountPaise, 0);
  if (cashPaise > 0 && cashPaise >= settings.limits.cashWarningPaise) {
    warnings.push({ code: "cash_limit", limitPaise: settings.limits.cashWarningPaise });
  }
  // Spec 019b C9: the same cheque number on another live cheque is a warning, never a block. Cheques on this same receipt count too.
  const seenCheques = new Set<string>();
  for (const m of modeLines) {
    if (m.mode !== "cheque" || !m.reference) continue;
    const same = await db
      .prepare("SELECT COUNT(*) AS n FROM payments WHERE mode = 'cheque' AND reference = ?1 AND voided_at IS NULL AND id <> ?2 AND COALESCE(lead_payment_id, '') <> ?2")
      .bind(m.reference, id)
      .first<{ n: number }>();
    if ((same?.n ?? 0) > 0 || seenCheques.has(m.reference)) {
      if (!warnings.some((w) => w.code === "duplicate_cheque_number" && w.reference === m.reference)) warnings.push({ code: "duplicate_cheque_number", reference: m.reference });
    }
    seenCheques.add(m.reference);
  }

  // Share the allocations out over the modes in order: the first mode pays the first invoices, and so on, so no row is over-allocated.
  const rowsOut = modeLines.map((m, i) => ({ ...m, rowId: i === 0 ? id : newId(), left: m.amountPaise, allocs: [] as { invoiceId?: string; openingBalanceId?: string; amountPaise: number }[] }));
  let at = 0;
  for (const a of pl.allocations) {
    let need = a.amountPaise;
    while (need > 0) {
      while (rowsOut[at]!.left === 0) at++;
      const take = Math.min(need, rowsOut[at]!.left);
      rowsOut[at]!.allocs.push({ ...a, amountPaise: take });
      rowsOut[at]!.left -= take;
      need -= take;
    }
  }

  const now = new Date().toISOString();
  const statements = [];
  if (autoOrderId) {
    const orderFy = financialYearOf(today);
    statements.push(
      db.prepare(`INSERT INTO number_series (series, fy, last_no) VALUES ('ORD', ?1, 1) ON CONFLICT (series, fy) DO UPDATE SET last_no = last_no + 1`).bind(orderFy),
      db
        .prepare(
          `INSERT INTO orders (id, created_at, created_by, updated_at, updated_by, order_no, fy, serial, customer_id, description, expected_date, status, remarks, header_json)
           VALUES (?1, ?2, ?3, ?2, ?3, ${printedNumberSql("(SELECT last_no FROM number_series WHERE series = 'ORD' AND fy = ?4)", ["?7", "?8", "?9"])}, ?4,
                   (SELECT last_no FROM number_series WHERE series = 'ORD' AND fy = ?4), ?5, 'Advance', NULL, 'open', NULL, ?6)`,
        )
        .bind(autoOrderId, now, user.id, orderFy, pl.customerId, JSON.stringify({ business: settings.business, bank: settings.bank, texts: settings.texts, numbering: settings.numbering, print: settings.print, logo: settings.logo }), ...printedNumberValues(settings.numbering, "ORD", orderFy)),
      auditStatement(db, { actor: user.id, action: "order_create", entity: "order", entityId: autoOrderId, detail: { customerId: pl.customerId, automatic: true, receiptOf: id } }),
    );
  }
  if (numbered) {
    statements.push(
      db.prepare(`INSERT INTO number_series (series, fy, last_no) VALUES ('PAY', ?1, 1) ON CONFLICT (series, fy) DO UPDATE SET last_no = last_no + 1`).bind(fy),
    );
  }
  const headerJson = JSON.stringify({ business: settings.business, bank: settings.bank, texts: settings.texts, numbering: settings.numbering, print: settings.print, logo: settings.logo });
  rowsOut.forEach((m, i) => {
    if (i === 0) {
      statements.push(
        db
          .prepare(
            `INSERT INTO payments (id, created_at, created_by, updated_at, updated_by, kind, receipt_no, fy, serial, receipt_date, customer_id,
               payer_name, payer_mobile, payer_pan, payer_address, mode, reference, amount_paise, remarks, input_json, advance_summary_json, header_json, order_id)
             VALUES (?1, ?2, ?3, ?2, ?3, ?4,
               ${numbered ? printedNumberSql("(SELECT last_no FROM number_series WHERE series = 'PAY' AND fy = ?5)", ["?20", "?21", "?22"]) : "NULL"},
               ?5, ${numbered ? `(SELECT last_no FROM number_series WHERE series = 'PAY' AND fy = ?5)` : "NULL"},
               ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)`,
          )
          .bind(
            id, now, user.id, pl.kind, fy, b.date, pl.customerId, pl.payer.name, pl.payer.mobile, pl.payer.pan, pl.payer.address,
            m.mode, m.reference, m.amountPaise, b.remarks, canonical(b), advanceSummary ? JSON.stringify(advanceSummary) : null,
            headerJson, pl.orderId, ...(numbered ? printedNumberValues(settings.numbering, "PAY", fy) : []),
          ),
      );
    } else {
      // A further mode of the same receipt: it repeats the lead's receipt number and points at the lead.
      statements.push(
        db
          .prepare(
            `INSERT INTO payments (id, created_at, created_by, updated_at, updated_by, kind, receipt_no, fy, serial, receipt_date, customer_id,
               payer_name, payer_mobile, payer_pan, payer_address, mode, reference, amount_paise, remarks, input_json, advance_summary_json, header_json, order_id, lead_payment_id)
             VALUES (?1, ?2, ?3, ?2, ?3, ?4, (SELECT receipt_no FROM payments WHERE id = ?5), ?6, NULL, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, NULL, ?18, ?19, ?5)`,
          )
          .bind(m.rowId, now, user.id, pl.kind, id, fy, b.date, pl.customerId, pl.payer.name, pl.payer.mobile, pl.payer.pan, pl.payer.address, m.mode, m.reference, m.amountPaise, b.remarks, JSON.stringify({ receiptOf: id }), headerJson, pl.orderId),
      );
    }
    if (pl.pendingInvoiceId) {
      // Spec 019c R5: the money is linked to the pending sale, and applied when its rate is fixed.
      statements.push(db.prepare("UPDATE payments SET pending_invoice_id = ?2 WHERE id = ?1").bind(m.rowId, pl.pendingInvoiceId));
    }
    if (m.mode === "cheque") {
      // Spec 019b C1, C8: the cheque details, and the first event: every cheque starts as 'received'.
      statements.push(
        db.prepare("UPDATE payments SET cheque_bank = ?2, cheque_date = ?3, cheque_drawer = ?4 WHERE id = ?1").bind(m.rowId, m.chequeBank, m.chequeDate, m.chequeDrawer),
        db
          .prepare("INSERT INTO cheque_events (id, payment_id, status, at, actor, reason, created_at, created_by) VALUES (?1, ?2, 'received', ?3, ?4, NULL, ?3, ?4)")
          .bind(newId(), m.rowId, now, user.id),
      );
    }
    for (const a of m.allocs) {
      statements.push(
        db
          .prepare(`INSERT INTO payment_allocations (id, payment_id, invoice_id, opening_balance_id, amount_paise, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
          .bind(newId(), m.rowId, a.invoiceId ?? null, a.openingBalanceId ?? null, a.amountPaise, now, user.id),
      );
    }
    statements.push(
      auditStatement(db, {
        actor: user.id,
        action: "payment_create",
        entity: "payment",
        entityId: m.rowId,
        detail: { kind: pl.kind, mode: m.mode, amountPaise: m.amountPaise, allocated: m.allocs.length, ...(rowsOut.length > 1 ? { receiptModes: rowsOut.length, receiptLead: id } : {}) },
      }),
    );
  });
  // The automatic order is named after the receipt it was opened for. The receipt number exists only after the numbering statement above.
  if (autoOrderId) statements.push(db.prepare("UPDATE orders SET description = 'Advance ' || COALESCE((SELECT receipt_no FROM payments WHERE id = ?1), '') WHERE id = ?2").bind(id, autoOrderId));

  try {
    await db.batch(statements);
  } catch (e) {
    if (isUniqueError(e)) {
      const again = classifyReplay(await db.prepare("SELECT * FROM payments WHERE id = ?1").bind(id).first<DbPayment>(), (row) => row.input_json === canonical(b));
      if (again.kind === "replay") return c.json<PaymentSaveResponse>({ payment: (await respond(db, id))!, warnings: [] });
      return c.json({ error: "id_conflict", message: "This id is already used by a different payment" }, 409);
    }
    const g = guardCode(e);
    if (g) return c.json({ error: g, message: g === "exceeds_due" ? "An invoice would be paid more than it owes. Check the amounts." : "The amounts allocated are more than the payment." }, 409);
    throw e;
  }
  return c.json<PaymentSaveResponse>({ payment: (await respond(db, id))!, warnings }, 201);
});

// ---- search (R9) ----
const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");
/** Spec 019b: the current cheque status of payment p, read from its history (the last event). */
const LATEST_CHEQUE = "(SELECT e.status FROM cheque_events e WHERE e.payment_id = p.id ORDER BY e.at DESC, e.rowid DESC LIMIT 1)";
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

paymentRoutes.get("/", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  const customerId = c.req.query("customerId");
  const mode = c.req.query("mode");
  const kind = c.req.query("kind");
  const status = c.req.query("status");
  const chequeStatus = c.req.query("chequeStatus");
  const from = c.req.query("from");
  const to = c.req.query("to");
  const offset = Math.max(0, Number.parseInt(c.req.query("cursor") ?? "0", 10) || 0);
  if ((from && !isDate(from)) || (to && !isDate(to))) return c.json({ error: "invalid_date" }, 400);

  const where: string[] = [];
  const args: unknown[] = [];
  const add = (v: unknown) => (args.push(v), `?${args.length}`);
  if (q) {
    where.push(`(p.receipt_no LIKE ${add(`%${escapeLike(q.toUpperCase())}%`)} ESCAPE '\\' OR p.payer_name LIKE ${add(`%${escapeLike(nameSearchKey(q))}%`)} ESCAPE '\\' OR p.reference LIKE ${add(`%${escapeLike(q)}%`)} ESCAPE '\\')`);
  }
  // Feedback point 3: a receipt with several modes is listed once (by its lead row), with all its modes and the total.
  where.push("p.lead_payment_id IS NULL");
  if (customerId) where.push(`p.customer_id = ${add(customerId)}`);
  if (mode) {
    const m = add(mode);
    where.push(`(p.mode = ${m} OR EXISTS (SELECT 1 FROM payments f WHERE f.lead_payment_id = p.id AND f.mode = ${m}))`);
  }
  if (kind) where.push(`p.kind = ${add(kind)}`);
  if (status === "active") where.push(`(p.voided_at IS NULL OR EXISTS (SELECT 1 FROM payments f WHERE f.lead_payment_id = p.id AND f.voided_at IS NULL))`);
  if (status === "voided") where.push(`(p.voided_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM payments f WHERE f.lead_payment_id = p.id AND f.voided_at IS NULL))`);
  if (from) where.push(`p.receipt_date >= ${add(from)}`);
  if (to) where.push(`p.receipt_date <= ${add(to)}`);
  // Spec 019b C12: the cheque filter. "pending" is a cheque not yet cleared or bounced.
  if (chequeStatus && chequeStatus !== "all") {
    if (!["pending", "received", "deposited", "cleared", "bounced"].includes(chequeStatus)) return c.json({ error: "invalid_cheque_status" }, 400);
    where.push("p.mode = 'cheque'");
    where.push(chequeStatus === "pending" ? `${LATEST_CHEQUE} IN ('received', 'deposited')` : `${LATEST_CHEQUE} = ${add(chequeStatus)}`);
  }

  const rows = (
    await c.env.DB.prepare(
      `SELECT p.*,
         (SELECT COALESCE(SUM(x.amount_paise - COALESCE((SELECT SUM(a.amount_paise) FROM payment_allocations a WHERE a.payment_id = x.id AND a.reversed_at IS NULL), 0) - COALESCE((SELECT SUM(r.amount_paise) FROM payment_refunds r WHERE r.payment_id = x.id AND r.reversed_at IS NULL), 0)), 0)
            FROM payments x WHERE (x.id = p.id OR x.lead_payment_id = p.id) AND x.voided_at IS NULL) AS remaining_paise,
         (SELECT SUM(x.amount_paise) FROM payments x WHERE x.id = p.id OR x.lead_payment_id = p.id) AS total_paise,
         (SELECT COUNT(*) FROM payments x WHERE x.lead_payment_id = p.id AND x.voided_at IS NULL) AS live_followers,
         ${LATEST_CHEQUE} AS cheque_status
       FROM payments p ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY p.receipt_date DESC, p.created_at DESC, p.id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}`,
    )
      .bind(...args)
      .all<DbPayment & { remaining_paise: number; total_paise: number; live_followers: number; cheque_status: ChequeStatus | null }>()
  ).results;
  // The further modes of the receipts on this page, in the order they were typed.
  const pageRows = rows.slice(0, PAGE_SIZE);
  const extraModes = new Map<string, PaymentMode[]>();
  if (pageRows.length) {
    const marks = pageRows.map((_, i) => `?${i + 1}`).join(", ");
    const followers = (await c.env.DB.prepare(`SELECT lead_payment_id AS lead, mode FROM payments WHERE lead_payment_id IN (${marks}) ORDER BY rowid`).bind(...pageRows.map((r) => r.id)).all<{ lead: string; mode: PaymentMode }>()).results;
    for (const f of followers) extraModes.set(f.lead, [...(extraModes.get(f.lead) ?? []), f.mode]);
  }
  const body: PaymentListResponse = {
    items: pageRows.map<PaymentSummary>((r) => ({
      id: r.id,
      kind: r.kind,
      receiptNo: r.receipt_no,
      receiptDate: r.receipt_date,
      payerName: r.payer_name,
      mode: r.mode,
      modes: [r.mode, ...(extraModes.get(r.id) ?? [])],
      amountPaise: r.total_paise,
      remainingPaise: r.remaining_paise,
      voided: r.voided_at !== null && r.live_followers === 0,
      chequeStatus: r.cheque_status ?? null,
    })),
    nextCursor: rows.length > PAGE_SIZE ? String(offset + PAGE_SIZE) : null,
  };
  return c.json(body);
});

paymentRoutes.get("/:id", async (c) => {
  const found = await respond(c.env.DB, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  return c.json(found);
});

/** Remarks are the only thing that can change on a payment (R11). */
paymentRoutes.patch("/:id", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = paymentRemarksSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const rows = await receiptRows(db, c.req.param("id"));
  const lead = rows[0];
  if (!lead) return c.json({ error: "not_found" }, 404);
  const next = parsed.data.remarks || null;
  if (next === lead.remarks) return c.json((await respond(db, lead.id))!);
  // The remarks belong to the whole receipt, so every mode's row carries the same text.
  await db.batch([
    revisionStatement(db, { entity: "payment", entityId: lead.id, snapshot: lead, reason: "remarks changed", actor: user.id }),
    db.prepare("UPDATE payments SET remarks = ?2, updated_at = ?3, updated_by = ?4 WHERE id = ?1 OR lead_payment_id = ?1").bind(lead.id, next, new Date().toISOString(), user.id),
    auditStatement(db, { actor: user.id, action: "payment_remarks", entity: "payment", entityId: lead.id }),
  ]);
  return c.json((await respond(db, lead.id))!);
});

/** Spec 015 R8, M7: voiding reverses the allocations in the same batch. Old gold receipts are voided with their receipt. */
paymentRoutes.post("/:id/void", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = voidPaymentSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const rows = await receiptRows(db, c.req.param("id"));
  if (rows.length === 0) return c.json({ error: "not_found" }, 404);
  // Voiding a receipt voids every one of its modes still live (a mode that was a bounced cheque is already voided and stays as it is).
  const live = rows.filter((r) => !r.voided_at);
  if (live.length === 0) return c.json({ error: "already_voided", message: "This payment is already voided" }, 409);
  for (const r of live) {
    if ((await refundedOf(db, r.id)) > 0) return c.json({ error: "has_refunds", message: "This payment has refunds. Reverse the refunds first." }, 409);
    if (r.kind === "old_gold") return c.json({ error: "old_gold_payment", message: "This payment came from an old gold receipt. Void the old gold receipt instead." }, 409);
  }
  const now = new Date().toISOString();
  const statements = [];
  for (const r of live) {
    const liveAllocs = (await allocationsOf(db, r.id)).filter((a) => !a.reversed_at);
    statements.push(
      db.prepare("UPDATE payments SET voided_at = ?2, voided_by = ?3, void_reason = ?4, updated_at = ?2, updated_by = ?3 WHERE id = ?1").bind(r.id, now, user.id, parsed.data.reason),
      ...liveAllocs.map((a) => db.prepare("UPDATE payment_allocations SET reversed_at = ?2, reversed_by = ?3, reverse_reason = ?4 WHERE id = ?1").bind(a.id, now, user.id, `payment ${r.receipt_no ?? r.id} voided`)),
      auditStatement(db, { actor: user.id, action: "payment_void", entity: "payment", entityId: r.id, detail: { reason: parsed.data.reason, reversedAllocations: liveAllocs.length } }),
    );
  }
  await db.batch(statements);
  return c.json((await respond(db, rows[0]!.id))!);
});

/** Spec 019b C12: the cheques not yet cleared or bounced, for the Payments page. Declared before /:id routes. */
/** Spec 019b C12: cheques still out (received or deposited, not voided). Shared with the dashboard (spec 030). */
export async function pendingCheques(db: D1Database): Promise<ChequePendingResponse> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS n, COALESCE(SUM(p.amount_paise), 0) AS total FROM payments p
     WHERE p.mode = 'cheque' AND p.voided_at IS NULL AND ${LATEST_CHEQUE} IN ('received', 'deposited')`,
  ).first<{ n: number; total: number }>();
  return { count: row?.n ?? 0, totalPaise: row?.total ?? 0 };
}

paymentRoutes.get("/cheques/pending", async (c) => c.json<ChequePendingResponse>(await pendingCheques(c.env.DB)));

/**
 * Spec 019b C2 to C6: move a cheque along its statuses. Deposited and cleared change no money.
 * A bounce is one batch: the event, the payment voided with the reason, and every live allocation reversed.
 */
paymentRoutes.post("/:id/cheque", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = chequeMoveSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const found = await loadPayment(db, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  if (found.row.mode !== "cheque") return c.json({ error: "not_a_cheque", message: "Only a cheque payment has a cheque status" }, 400);
  const { status, reason } = parsed.data;
  const current = (found.events.at(-1)?.status ?? "received") as ChequeStatus;
  const allowed: Record<ChequeStatus, ChequeStatus[]> = { received: ["deposited", "bounced"], deposited: ["cleared", "bounced"], cleared: ["bounced"], bounced: [] };
  if (!allowed[current].includes(status)) {
    return c.json({ error: "invalid_cheque_move", message: `A cheque that is ${current} cannot be marked ${status}` }, 409);
  }
  if (found.row.voided_at) return c.json({ error: "voided", message: "This payment is voided" }, 409);
  if (status === "bounced" && !user.permissions.includes("payments.void")) {
    return c.json({ error: "forbidden", message: "Only the owner can mark a cheque bounced", permission: "payments.void" }, 403);
  }
  const now = new Date().toISOString();
  const event = db
    .prepare("INSERT INTO cheque_events (id, payment_id, status, at, actor, reason, created_at, created_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?4, ?5)")
    .bind(newId(), found.row.id, status, now, user.id, reason);

  if (status !== "bounced") {
    await db.batch([event, auditStatement(db, { actor: user.id, action: `cheque_${status}`, entity: "payment", entityId: found.row.id, detail: { status } })]);
  } else {
    if ((await refundedOf(db, found.row.id)) > 0) {
      return c.json({ error: "has_refunds", message: "This payment has refunds. Reverse the refunds first." }, 409);
    }
    const live = found.allocs.filter((a) => !a.reversed_at);
    await db.batch([
      event,
      db
        .prepare("UPDATE payments SET voided_at = ?2, voided_by = ?3, void_reason = ?4, updated_at = ?2, updated_by = ?3 WHERE id = ?1")
        .bind(found.row.id, now, user.id, `Cheque bounced: ${reason}`),
      ...live.map((a) =>
        db
          .prepare("UPDATE payment_allocations SET reversed_at = ?2, reversed_by = ?3, reverse_reason = ?4 WHERE id = ?1")
          .bind(a.id, now, user.id, `cheque ${found.row.reference ?? found.row.id} bounced`),
      ),
      auditStatement(db, {
        actor: user.id,
        action: "cheque_bounced",
        entity: "payment",
        entityId: found.row.id,
        detail: { reason, reference: found.row.reference, reversedAllocations: live.length },
      }),
    ]);
  }
  return c.json((await respond(db, found.row.id))!);
});

/** Spec 016 R8: pay money back from an advance. Refunds are never deleted; they are reversed. */
paymentRoutes.post("/:id/refunds", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = refundRequestSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const b = parsed.data;
  const found = await loadPayment(db, c.req.param("id"));
  if (!found) return c.json({ error: "not_found" }, 404);
  if (found.row.voided_at) return c.json({ error: "payment_voided", message: "This payment is voided" }, 409);
  const remaining = found.row.amount_paise - allocatedNow(found.allocs) - found.refunded;
  if (b.amountPaise > remaining) return c.json({ error: "exceeds_remaining", message: `Only ₹${(remaining / 100).toFixed(2)} is left on this payment`, remainingPaise: remaining }, 400);
  if (b.date > indiaDate(c.get("now"))) return c.json({ error: "future_date", message: "A refund cannot be dated in the future" }, 400);
  const id = b.id ?? newId();
  const existing = await db.prepare("SELECT payment_id, amount_paise FROM payment_refunds WHERE id = ?1").bind(id).first<{ payment_id: string; amount_paise: number }>();
  if (existing) {
    if (existing.payment_id === found.row.id && existing.amount_paise === b.amountPaise) return c.json((await respond(db, found.row.id))!);
    return c.json({ error: "id_conflict", message: "This id is already used by a different refund" }, 409);
  }
  try {
    await db.batch([
      db
        .prepare(`INSERT INTO payment_refunds (id, payment_id, amount_paise, mode, reference, refund_date, remarks, created_at, created_by, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?8, ?9)`)
        .bind(id, found.row.id, b.amountPaise, b.mode, b.reference ?? null, b.date, b.remarks ?? null, new Date().toISOString(), user.id),
      auditStatement(db, { actor: user.id, action: "payment_refund", entity: "payment", entityId: found.row.id, detail: { amountPaise: b.amountPaise, mode: b.mode } }),
    ]);
  } catch (e) {
    if (guardCode(e) || guardCodeRefund(e)) return c.json({ error: "exceeds_remaining", message: "A refund is more than this payment still holds." }, 409);
    throw e;
  }
  return c.json((await respond(db, found.row.id))!, 201);
});

/** Spec 015 R7: one allocation is undone; the money goes back to the payment's remaining. */
allocationRoutes.post("/:id/reverse", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = reverseAllocationSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const alloc = await db.prepare("SELECT id, payment_id, reversed_at FROM payment_allocations WHERE id = ?1").bind(c.req.param("id")).first<{ id: string; payment_id: string; reversed_at: string | null }>();
  if (!alloc) return c.json({ error: "not_found" }, 404);
  if (alloc.reversed_at) return c.json({ error: "already_reversed", message: "This allocation is already reversed" }, 409);
  const payment = await db.prepare("SELECT voided_at FROM payments WHERE id = ?1").bind(alloc.payment_id).first<{ voided_at: string | null }>();
  if (payment?.voided_at) return c.json({ error: "payment_voided", message: "This payment is voided" }, 409);
  await db.batch([
    db.prepare("UPDATE payment_allocations SET reversed_at = ?2, reversed_by = ?3, reverse_reason = ?4 WHERE id = ?1").bind(alloc.id, new Date().toISOString(), user.id, parsed.data.reason),
    auditStatement(db, { actor: user.id, action: "allocation_reverse", entity: "payment", entityId: alloc.payment_id, detail: { allocation: alloc.id, reason: parsed.data.reason } }),
  ]);
  return c.json((await respond(db, alloc.payment_id))!);
});
