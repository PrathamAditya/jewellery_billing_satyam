import { Hono } from "hono";
import {
  PURITY_RATE_KIND,
  REMINDER_DAYS,
  createOrderItemSchema,
  finalBillSchema,
  indiaDate,
  lockRatesSchema,
  newId,
  removeOrderItemSchema,
  updateOrderItemSchema,
  updateOrderSchema,
  type InvoiceResponse,
  type OrderReminder,
  type OrderRemindersResponse,
  type OrderResponse,
  type ReminderReason,
} from "@jewellery/shared";
import type { AppEnv } from "../env";
import { auditStatement } from "../db/audit";
import { readJson, validationBody } from "../http";
import { invoiceRoutes } from "../invoices/routes";
import { applicableRate } from "../rates/routes";
import { itemFigures } from "./figures";
import { billState, priced, allItems, type DbItem } from "./itemsView";
import { orderViewById } from "./routes";

/**
 * Spec 016b: order items, rate lock, one-click final bill and delivery reminders.
 * Mounted before the order routes in index.ts, so `/reminders` is not taken for an order id.
 */
export const orderItemRoutes = new Hono<AppEnv>();

type OrderRow = { id: string; order_no: string; customer_id: string; status: string; description: string; expected_date: string | null };

const isUniqueError = (e: unknown) => e instanceof Error && /UNIQUE constraint failed/i.test(e.message);

async function loadOrderRow(db: D1Database, id: string) {
  return db.prepare("SELECT id, order_no, customer_id, status, description, expected_date FROM orders WHERE id = ?1").bind(id).first<OrderRow>();
}

const viewOf = async (db: D1Database, orderId: string): Promise<OrderResponse> => (await orderViewById(db, orderId))!;

const NOT_OPEN = { error: "order_not_open", message: "Items can be changed only while the order is open." } as const;

const canonicalItem = (b: { description: string; purity: string; hsn: string; grossWeightMg: number; netWeightMg: number; polishBps: number; labourRatePaisePerKg: number; goldRatePaisePerKg: number | null; notes: string | null; needsHallmark: boolean; extraWork: string | null }) =>
  JSON.stringify([b.description, b.purity, b.hsn, b.grossWeightMg, b.netWeightMg, b.polishBps, b.labourRatePaisePerKg, b.goldRatePaisePerKg, b.notes, b.needsHallmark, b.extraWork]);

// ---- reminders (R10) ----

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Open orders due within a week (or overdue) that still have something undone, with the reasons. */
export async function remindersFor(db: D1Database, today: string): Promise<OrderRemindersResponse> {
  const orders = (
    await db
      .prepare(
        `SELECT o.id, o.order_no, o.description, o.expected_date, cu.name AS customer_name, cu.mobile AS customer_mobile
         FROM orders o JOIN customers cu ON cu.id = o.customer_id
         WHERE o.status = 'open' AND o.expected_date IS NOT NULL AND o.expected_date <= ?1
         ORDER BY o.expected_date, o.order_no`,
      )
      .bind(addDays(today, REMINDER_DAYS))
      .all<{ id: string; order_no: string; description: string; expected_date: string; customer_name: string; customer_mobile: string | null }>()
  ).results;
  const out: OrderReminder[] = [];
  for (const o of orders) {
    const items = (await allItems(db, o.id)).filter((i) => !i.removed_at && !i.billed_invoice_id);
    const pending = items
      .map((i) => {
        const reasons: ReminderReason[] = [];
        if (i.ready !== 1) reasons.push("not_ready");
        if (i.needs_hallmark === 1 && i.hallmark_done !== 1) reasons.push("hallmark_pending");
        if (i.extra_work && i.extra_work_done !== 1) reasons.push("extra_work_pending");
        return { itemId: i.id, description: i.description, reasons, extraWork: i.extra_work };
      })
      .filter((i) => i.reasons.length > 0);
    if (pending.length === 0) continue;
    out.push({
      orderId: o.id,
      orderNo: o.order_no,
      customerName: o.customer_name,
      customerMobile: o.customer_mobile,
      description: o.description,
      expectedDate: o.expected_date,
      daysLeft: daysBetween(today, o.expected_date),
      items: pending,
    });
  }
  return { items: out, count: out.length, withinDays: REMINDER_DAYS };
}

orderItemRoutes.get("/reminders", async (c) => c.json(await remindersFor(c.env.DB, indiaDate(c.get("now")))));

// ---- order details that can change later: the delivery date (R10) ----

orderItemRoutes.patch("/:id", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = updateOrderSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const o = await loadOrderRow(db, c.req.param("id"));
  if (!o) return c.json({ error: "not_found" }, 404);
  if (o.status !== "open") return c.json({ error: "order_not_open", message: "Only an open order can be changed." }, 409);
  const b = parsed.data;
  const description = b.description === undefined ? o.description : (b.description ?? "");
  const expected = b.expectedDate === undefined ? o.expected_date : b.expectedDate;
  const sets = ["updated_at = ?2", "updated_by = ?3", "description = ?4", "expected_date = ?5"];
  const args: unknown[] = [o.id, new Date().toISOString(), user.id, description, expected];
  if (b.remarks !== undefined) {
    sets.push("remarks = ?6");
    args.push(b.remarks);
  }
  await db.batch([
    db.prepare(`UPDATE orders SET ${sets.join(", ")} WHERE id = ?1`).bind(...args),
    auditStatement(db, { actor: user.id, action: "order_update", entity: "order", entityId: o.id, detail: { expectedDate: expected, description } }),
  ]);
  return c.json(await viewOf(db, o.id));
});

// ---- items (R1 to R6) ----

orderItemRoutes.post("/:id/items", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = createOrderItemSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const b = parsed.data;
  const o = await loadOrderRow(db, c.req.param("id"));
  if (!o) return c.json({ error: "not_found" }, 404);
  if (o.status !== "open") return c.json(NOT_OPEN, 409);
  const id = b.id ?? newId();
  const canonical = canonicalItem(b);
  const replayOf = async () => {
    const row = await db.prepare("SELECT * FROM order_items WHERE id = ?1").bind(id).first<DbItem>();
    if (!row) return null;
    if (row.order_id !== o.id) return "conflict" as const;
    const same =
      canonicalItem({ description: row.description, purity: row.purity, hsn: row.hsn, grossWeightMg: row.gross_weight_mg, netWeightMg: row.net_weight_mg, polishBps: row.polish_bps, labourRatePaisePerKg: row.labour_rate_paise_per_kg, goldRatePaisePerKg: row.gold_rate_paise_per_kg, notes: row.notes, needsHallmark: row.needs_hallmark === 1, extraWork: row.extra_work }) === canonical;
    return same ? ("replay" as const) : ("conflict" as const);
  };
  const first = await replayOf();
  if (first === "conflict") return c.json({ error: "id_conflict", message: "This id is already used by a different item" }, 409);
  if (first === "replay") return c.json(await viewOf(db, o.id), 200);

  const now = new Date().toISOString();
  const today = indiaDate(c.get("now"));
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO order_items (id, created_at, created_by, updated_at, updated_by, order_id, line_no, description, purity, hsn, gross_weight_mg, net_weight_mg, polish_bps,
               labour_rate_paise_per_kg, gold_rate_paise_per_kg, rate_fixed_on, notes, needs_hallmark, extra_work)
             VALUES (?1, ?2, ?3, ?2, ?3, ?4, (SELECT COALESCE(MAX(line_no), 0) + 1 FROM order_items WHERE order_id = ?4), ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`,
          )
          .bind(id, now, user.id, o.id, b.description, b.purity, b.hsn, b.grossWeightMg, b.netWeightMg, b.polishBps, b.labourRatePaisePerKg, b.goldRatePaisePerKg, b.goldRatePaisePerKg === null ? null : today, b.notes, b.needsHallmark ? 1 : 0, b.extraWork),
        auditStatement(db, { actor: user.id, action: "order_item_add", entity: "order", entityId: o.id, detail: { itemId: id, description: b.description, netWeightMg: b.netWeightMg } }),
      ]);
      break;
    } catch (e) {
      if (!isUniqueError(e)) throw e;
      const again = await replayOf();
      if (again === "replay") break;
      if (again === "conflict") return c.json({ error: "id_conflict", message: "This id is already used by a different item" }, 409);
      if (attempt === 1) throw e;
    }
  }
  return c.json(await viewOf(db, o.id), 201);
});

type Change = { field: string; from: unknown; to: unknown };

orderItemRoutes.patch("/:id/items/:itemId", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = updateOrderItemSchema.safeParse(await readJson(c));
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const b = parsed.data;
  const o = await loadOrderRow(db, c.req.param("id"));
  if (!o) return c.json({ error: "not_found" }, 404);
  if (o.status !== "open") return c.json(NOT_OPEN, 409);
  const item = await db.prepare("SELECT * FROM order_items WHERE id = ?1 AND order_id = ?2").bind(c.req.param("itemId"), o.id).first<DbItem>();
  if (!item) return c.json({ error: "not_found" }, 404);
  if (item.removed_at) return c.json({ error: "item_removed", message: "This item was removed." }, 409);
  if (item.billed_invoice_id) return c.json({ error: "item_billed", message: "This item is already billed, so it cannot be changed." }, 409);

  const changes: Change[] = [];
  const sets: string[] = [];
  const args: unknown[] = [];
  const set = (column: string, field: string, from: unknown, to: unknown) => {
    if (to === undefined || from === to) return;
    changes.push({ field, from, to });
    args.push(to);
    sets.push(`${column} = ?${args.length + 1}`);
  };
  set("description", "description", item.description, b.description);
  set("purity", "purity", item.purity, b.purity);
  set("hsn", "hsn", item.hsn, b.hsn);
  set("gross_weight_mg", "grossWeightMg", item.gross_weight_mg, b.grossWeightMg);
  set("net_weight_mg", "netWeightMg", item.net_weight_mg, b.netWeightMg);
  set("polish_bps", "polishBps", item.polish_bps, b.polishBps);
  set("labour_rate_paise_per_kg", "labourRatePaisePerKg", item.labour_rate_paise_per_kg, b.labourRatePaisePerKg);
  set("gold_rate_paise_per_kg", "goldRatePaisePerKg", item.gold_rate_paise_per_kg, b.goldRatePaisePerKg);
  if (b.goldRatePaisePerKg !== undefined && b.goldRatePaisePerKg !== item.gold_rate_paise_per_kg) set("rate_fixed_on", "rateFixedOn", item.rate_fixed_on, b.goldRatePaisePerKg === null ? null : indiaDate(c.get("now")));
  set("notes", "notes", item.notes, b.notes);
  set("needs_hallmark", "needsHallmark", item.needs_hallmark, b.needsHallmark === undefined ? undefined : b.needsHallmark ? 1 : 0);
  set("hallmark_done", "hallmarkDone", item.hallmark_done, b.hallmarkDone === undefined ? undefined : b.hallmarkDone ? 1 : 0);
  set("extra_work", "extraWork", item.extra_work, b.extraWork);
  set("extra_work_done", "extraWorkDone", item.extra_work_done, b.extraWorkDone === undefined ? undefined : b.extraWorkDone ? 1 : 0);
  const now = new Date().toISOString();
  if (b.ready !== undefined && (b.ready ? 1 : 0) !== item.ready) {
    changes.push({ field: "ready", from: item.ready === 1, to: b.ready });
    args.push(b.ready ? 1 : 0);
    sets.push(`ready = ?${args.length + 1}`);
    args.push(b.ready ? now : null);
    sets.push(`ready_at = ?${args.length + 1}`);
  }
  if (changes.length === 0) return c.json(await viewOf(db, o.id));

  const gross = b.grossWeightMg ?? item.gross_weight_mg;
  const net = b.netWeightMg ?? item.net_weight_mg;
  if (gross !== 0 && gross < net) return c.json({ error: "validation", issues: [{ field: "grossWeightMg", message: "Gross weight cannot be less than net weight" }] }, 400);

  const onlyReady = changes.every((x) => x.field === "ready");
  await db.batch([
    db.prepare(`UPDATE order_items SET ${sets.join(", ")}, updated_at = ?${args.length + 2}, updated_by = ?${args.length + 3} WHERE id = ?1`).bind(item.id, ...args, now, user.id),
    auditStatement(db, {
      actor: user.id,
      action: onlyReady ? (b.ready ? "order_item_ready" : "order_item_not_ready") : "order_item_update",
      entity: "order",
      entityId: o.id,
      detail: { itemId: item.id, lineNo: item.line_no, changes },
    }),
  ]);
  return c.json(await viewOf(db, o.id));
});

/** No hard deletes: the item stays in the table with removed_at, and the order page stops listing it. */
orderItemRoutes.post("/:id/items/:itemId/remove", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = removeOrderItemSchema.safeParse((await readJson(c)) ?? {});
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const o = await loadOrderRow(db, c.req.param("id"));
  if (!o) return c.json({ error: "not_found" }, 404);
  if (o.status !== "open") return c.json(NOT_OPEN, 409);
  const item = await db.prepare("SELECT * FROM order_items WHERE id = ?1 AND order_id = ?2").bind(c.req.param("itemId"), o.id).first<DbItem>();
  if (!item) return c.json({ error: "not_found" }, 404);
  if (item.removed_at) return c.json(await viewOf(db, o.id));
  if (item.billed_invoice_id) return c.json({ error: "item_billed", message: "This item is already billed, so it cannot be removed." }, 409);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE order_items SET removed_at = ?2, removed_by = ?3, remove_reason = ?4, updated_at = ?2, updated_by = ?3 WHERE id = ?1").bind(item.id, now, user.id, parsed.data.reason),
    auditStatement(db, { actor: user.id, action: "order_item_remove", entity: "order", entityId: o.id, detail: { itemId: item.id, lineNo: item.line_no, description: item.description, reason: parsed.data.reason } }),
  ]);
  return c.json(await viewOf(db, o.id));
});

// ---- rate lock from the day's saved rates (R3) ----

orderItemRoutes.post("/:id/lock-rates", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  const parsed = lockRatesSchema.safeParse((await readJson(c)) ?? {});
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const o = await loadOrderRow(db, c.req.param("id"));
  if (!o) return c.json({ error: "not_found" }, 404);
  if (o.status !== "open") return c.json(NOT_OPEN, 409);
  const today = indiaDate(c.get("now"));
  const date = parsed.data.date ?? today;
  if (date > today) return c.json({ error: "future_date", message: "A rate cannot be fixed on a future date" }, 400);

  const items = (await allItems(db, o.id)).filter((i) => !i.removed_at && !i.billed_invoice_id && i.gold_rate_paise_per_kg === null);
  const statements: D1PreparedStatement[] = [];
  const skipped: { itemId: string; description: string; reason: string }[] = [];
  const now = new Date().toISOString();
  let locked = 0;
  for (const i of items) {
    const kind = PURITY_RATE_KIND[i.purity as keyof typeof PURITY_RATE_KIND];
    if (!kind) {
      skipped.push({ itemId: i.id, description: i.description, reason: "This purity has no saved rate. Type the rate on the item." });
      continue;
    }
    const rate = await applicableRate(db, kind, date);
    if (!rate) {
      skipped.push({ itemId: i.id, description: i.description, reason: "No rate is saved for this metal yet." });
      continue;
    }
    statements.push(db.prepare("UPDATE order_items SET gold_rate_paise_per_kg = ?2, rate_fixed_on = ?3, updated_at = ?4, updated_by = ?5 WHERE id = ?1").bind(i.id, rate.pricePaisePerKg, date, now, user.id));
    locked++;
  }
  if (locked > 0) statements.push(auditStatement(db, { actor: user.id, action: "order_rate_lock", entity: "order", entityId: o.id, detail: { date, items: locked } }));
  if (statements.length > 0) await db.batch(statements);
  return c.json({ order: await viewOf(db, o.id), locked, skipped });
});

// ---- one-click final bill (R7, R8) ----

/**
 * The bill is made by the normal invoice API (the same handler the invoice screen uses), so the server works out every
 * figure itself, numbers it, checks stock and writes the audit row. Nothing here trusts a client total.
 */
orderItemRoutes.post("/:id/final-bill", async (c) => {
  const db = c.env.DB;
  const user = c.get("user");
  if (!user.permissions.includes("invoices.create")) return c.json({ error: "forbidden", message: "You do not have permission to make invoices", permission: "invoices.create" }, 403);
  const parsed = finalBillSchema.safeParse((await readJson(c)) ?? {});
  if (!parsed.success) return c.json(validationBody(parsed.error), 400);
  const o = await loadOrderRow(db, c.req.param("id"));
  if (!o) return c.json({ error: "not_found" }, 404);

  const live = (await allItems(db, o.id)).filter((i) => !i.removed_at);
  const toBill = live.filter((i) => !i.billed_invoice_id);
  const state = billState(o.status, live, toBill);
  if (!state.canMakeBill) {
    const billed = live.find((i) => i.billed_invoice_id);
    const code = toBill.length === 0 && live.length > 0 ? "already_billed" : "order_not_ready";
    return c.json({ error: code, message: state.billBlockedReason, invoiceId: code === "already_billed" ? billed?.billed_invoice_id ?? null : undefined }, 409);
  }

  const cust = await db.prepare("SELECT name, mobile, address, pan, voided_at FROM customers WHERE id = ?1").bind(o.customer_id).first<{ name: string; mobile: string | null; address: string | null; pan: string | null; voided_at: string | null }>();
  if (!cust || cust.voided_at) return c.json({ error: "customer_voided", message: "This order's customer is voided. Restore the customer first." }, 409);

  const now = c.get("now");
  const today = indiaDate(now);
  const body = {
    id: parsed.data.id ?? newId(),
    invoiceDate: today,
    customerId: o.customer_id,
    customerName: cust.name,
    customerMobile: cust.mobile,
    customerAddress: cust.address,
    customerPan: cust.pan,
    // The customer's state is not stored, so the bill starts as same-state and can be edited on the invoice page.
    taxMode: "intra",
    remarks: `Order ${o.order_no}`,
    lines: toBill.map((i) => ({
      description: i.description,
      purity: i.purity,
      hsn: i.hsn,
      grossWeightMg: i.gross_weight_mg === 0 ? i.net_weight_mg : i.gross_weight_mg,
      netWeightMg: i.net_weight_mg,
      polishBps: i.polish_bps,
      goldRatePaisePerKg: i.gold_rate_paise_per_kg!,
      labourRatePaisePerKg: i.labour_rate_paise_per_kg,
    })),
  };

  // The invoice routes read `user` and `now` from the request context, as the app's middleware sets them.
  const inner = new Hono<AppEnv>();
  inner.use("*", async (cx, next) => {
    cx.set("user", user);
    cx.set("now", now);
    await next();
  });
  inner.route("/", invoiceRoutes);
  const res = await inner.request("/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, c.env);
  const out = (await res.json()) as InvoiceResponse | { error?: string };
  if (res.status !== 200 && res.status !== 201) return c.json(out, res.status as 400 | 409);
  const invoice = out as InvoiceResponse;

  const at = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE invoices SET order_id = ?2 WHERE id = ?1").bind(invoice.id, o.id),
    ...toBill.map((i, n) =>
      db
        .prepare("UPDATE order_items SET billed_invoice_id = ?2, billed_at = ?3, billed_json = ?4, updated_at = ?3, updated_by = ?5 WHERE id = ?1 AND billed_invoice_id IS NULL")
        .bind(i.id, invoice.id, at, JSON.stringify({ figures: itemFigures(priced(i)), invoiceLineNo: n + 1, goldRatePaisePerKg: i.gold_rate_paise_per_kg }), user.id),
    ),
    auditStatement(db, { actor: user.id, action: "order_final_bill", entity: "order", entityId: o.id, detail: { invoiceId: invoice.id, invoiceNo: invoice.invoiceNo, items: toBill.length, payablePaise: invoice.payablePaise } }),
  ]);
  return c.json({ order: await viewOf(db, o.id), invoice: { id: invoice.id, invoiceNo: invoice.invoiceNo, payablePaise: invoice.payablePaise } }, res.status === 201 ? 201 : 200);
});
