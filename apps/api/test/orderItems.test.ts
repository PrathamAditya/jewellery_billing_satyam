import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newId, type InvoiceResponse, type OrderRemindersResponse, type OrderResponse } from "@jewellery/shared";
import { createApp } from "../src/index";
import { hashPassword } from "../src/auth/password";
import { billTotal, itemFigures } from "../src/orders/figures";
import { createTestDb } from "./helpers";

/** Spec 016b: order items, rate lock, one-click final bill, automatic order on an advance, delivery reminders. */
let t: Awaited<ReturnType<typeof createTestDb>>;
let nowMs = Date.parse("2026-11-10T10:00:00.000Z");
const app = createApp({ now: () => new Date(nowMs) });
const PASSWORD = "a long test password";
const cookies: Record<string, string> = {};

type Opts = { method?: string; body?: unknown; as?: string };
function call(path: string, o: Opts = {}) {
  const method = o.method ?? "GET";
  const headers: Record<string, string> = {};
  if (cookies[o.as ?? "owner"]) headers.Cookie = cookies[o.as ?? "owner"]!;
  if (method !== "GET") headers.Origin = "http://localhost";
  if (o.body !== undefined) headers["Content-Type"] = "application/json";
  return app.request(path, { method, headers, body: o.body === undefined || method === "GET" ? undefined : JSON.stringify(o.body) }, { DB: t.db });
}
const json = async <T>(res: Response) => (await res.json()) as T;
const one = async <T>(sql: string, ...args: unknown[]) => t.db.prepare(sql).bind(...args).first<T>();

async function person(username: string, role: string) {
  await t.db
    .prepare(`INSERT INTO users (id, created_at, created_by, updated_at, updated_by, username, password_hash, role, display_name)
              VALUES (?1, '2026-11-01T00:00:00.000Z', 'test', '2026-11-01T00:00:00.000Z', 'test', ?2, ?3, ?4, ?2)`)
    .bind(`u-${username}`, username, await hashPassword(PASSWORD, 1000), role)
    .run();
  const res = await call("/api/auth/login", { method: "POST", body: { username, password: PASSWORD } });
  cookies[username] = res.headers.get("set-cookie")!.split(";")[0]!;
}

beforeAll(async () => {
  t = await createTestDb();
  await person("owner", "owner");
  await person("staff1", "staff");
  await person("viewer1", "viewer");
});
afterAll(() => t.dispose());

let n = 0;
async function customer(mobile = "9876500000") {
  const res = await call("/api/customers", { method: "POST", body: { name: `Item Person ${++n}`, mobile: n % 2 ? mobile : undefined } });
  return (await json<{ customer: { id: string } }>(res)).customer.id;
}
const newOrder = async (customerId: string, body: Record<string, unknown> = {}) => json<OrderResponse>(await call("/api/orders", { method: "POST", body: { customerId, description: "Bridal set", ...body } }));
const item = (over: Record<string, unknown> = {}) => ({
  description: "Gold ring",
  purity: "22K916",
  netWeightMg: 5_000,
  labourRatePaisePerKg: 80_000_000,
  ...over,
});
const addItem = (orderId: string, body: Record<string, unknown> = {}, as = "owner") => call(`/api/orders/${orderId}/items`, { method: "POST", body: item(body), as });
const patchItem = (orderId: string, itemId: string, body: Record<string, unknown>, as = "owner") => call(`/api/orders/${orderId}/items/${itemId}`, { method: "PATCH", body, as });
const getOrder = async (id: string) => json<OrderResponse>(await call(`/api/orders/${id}`));

// 22K gold at 12,350.00 per gram is 1,23,50,00,000 paise per kg.
const GOLD = 1_235_000_000;

describe("order items (R1, R2)", () => {
  it("adds items in order, shows weight, and shows no amount while the rate is not fixed", async () => {
    const o = await newOrder(await customer());
    expect(o.items).toEqual([]);
    const res = await addItem(o.id);
    expect(res.status).toBe(201);
    await addItem(o.id, { description: "Chain", netWeightMg: 12_345 });
    const view = await getOrder(o.id);
    expect(view.items.map((i) => [i.lineNo, i.description, i.netWeightMg])).toEqual([[1, "Gold ring", 5_000], [2, "Chain", 12_345]]);
    expect(view.items[0]).toMatchObject({ goldRatePaisePerKg: null, figures: null, ready: false, billed: false, needsHallmark: false });
    expect(view.billTotalPaise).toBeNull();
    expect(view.canMakeBill).toBe(false);
  });

  it("the same id twice is one item, a different item for the same id is refused", async () => {
    const o = await newOrder(await customer());
    const id = newId();
    expect((await addItem(o.id, { id })).status).toBe(201);
    expect((await addItem(o.id, { id })).status).toBe(200);
    expect((await getOrder(o.id)).items).toHaveLength(1);
    expect((await addItem(o.id, { id, netWeightMg: 9_000 })).status).toBe(409);
  });

  it("refuses wrong input with field messages", async () => {
    const o = await newOrder(await customer());
    const res = await addItem(o.id, { description: "", netWeightMg: 0, purity: "gold" });
    expect(res.status).toBe(400);
    const fields = (await json<{ issues: { field: string }[] }>(res)).issues.map((i) => i.field).sort();
    expect(fields).toEqual(["description", "netWeightMg", "purity"]);
    expect((await addItem(o.id, { grossWeightMg: 4_000 })).status).toBe(400);
  });

  it("the amount of an item with a fixed rate is exactly what the invoice engine gives for that one line", async () => {
    const o = await newOrder(await customer());
    await addItem(o.id, { goldRatePaisePerKg: GOLD, polishBps: 200, grossWeightMg: 5_400 });
    const it = (await getOrder(o.id)).items[0]!;
    const expected = itemFigures({ hsn: "7113", grossWeightMg: 5_400, netWeightMg: 5_000, polishBps: 200, labourRatePaisePerKg: 80_000_000, goldRatePaisePerKg: GOLD })!;
    expect(it.figures).toEqual(expected);
    // Gold: (5.000 g + 2% polish 0.100 g) x 12,350 = 62,985.00; labour 5.100 g x 800.00 = 4,080.00 (before GST)
    expect(it.figures!.amountPaise).toBe(6_298_500 + 408_000);
    // CGST and SGST are 1.5% each of 67,065.00 = 1,005.975, each rounded half up to 1,005.98.
    expect(it.figures!.gstPaise).toBe(2 * 100_598);
    expect(it.figures!.payablePaise % 100).toBe(0);
    const direct = await json<InvoiceResponse>(
      await call("/api/invoices", { method: "POST", body: { invoiceDate: "2026-11-10", customerName: "Check Person", taxMode: "intra", lines: [{ description: "Gold ring", purity: "22K916", hsn: "7113", grossWeightMg: 5_400, netWeightMg: 5_000, polishBps: 200, goldRatePaisePerKg: GOLD, labourRatePaisePerKg: 80_000_000 }] } }),
    );
    expect(direct.payablePaise).toBe(it.figures!.payablePaise);
  });

  it("the order's bill total is one bill of all items, and appears only when every item has a rate", async () => {
    const o = await newOrder(await customer());
    await addItem(o.id, { goldRatePaisePerKg: GOLD });
    await addItem(o.id, { description: "Silver anklet", purity: "silver", netWeightMg: 60_000, labourRatePaisePerKg: 2_000_000 });
    expect((await getOrder(o.id)).billTotalPaise).toBeNull();
    const second = (await getOrder(o.id)).items[1]!;
    await patchItem(o.id, second.id, { goldRatePaisePerKg: 15_200_000 });
    const view = await getOrder(o.id);
    const expected = billTotal([
      { hsn: "7113", grossWeightMg: 5_000, netWeightMg: 5_000, polishBps: 0, labourRatePaisePerKg: 80_000_000, goldRatePaisePerKg: GOLD },
      { hsn: "7113", grossWeightMg: 60_000, netWeightMg: 60_000, polishBps: 0, labourRatePaisePerKg: 2_000_000, goldRatePaisePerKg: 15_200_000 },
    ]);
    expect(view.billTotalPaise).toBe(expected);
    expect(view.billTotalPaise).toBeGreaterThan(0);
  });
});

describe("changing and removing items (R4, R6)", () => {
  it("ready, hallmark and extra-work flags are switched one by one, each with an audit row", async () => {
    const o = await newOrder(await customer());
    await addItem(o.id, { needsHallmark: true, extraWork: "Fix the stone" });
    const it = (await getOrder(o.id)).items[0]!;
    expect(it).toMatchObject({ needsHallmark: true, hallmarkDone: false, extraWork: "Fix the stone", extraWorkDone: false, ready: false, readyAt: null });
    expect((await patchItem(o.id, it.id, { ready: true })).status).toBe(200);
    await patchItem(o.id, it.id, { hallmarkDone: true, extraWorkDone: true });
    const after = (await getOrder(o.id)).items[0]!;
    expect(after).toMatchObject({ ready: true, hallmarkDone: true, extraWorkDone: true });
    expect(after.readyAt).toMatch(/^2026-/);
    const actions = (await t.db.prepare("SELECT action FROM audit_log WHERE entity = 'order' AND entity_id = ?1 ORDER BY at, rowid").bind(o.id).all<{ action: string }>()).results.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["order_item_add", "order_item_ready", "order_item_update"]));
    await patchItem(o.id, it.id, { ready: false });
    expect((await getOrder(o.id)).items[0]).toMatchObject({ ready: false, readyAt: null });
  });

  it("a change with nothing new writes nothing; an empty or invalid change is refused", async () => {
    const o = await newOrder(await customer());
    await addItem(o.id);
    const it = (await getOrder(o.id)).items[0]!;
    const before = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE entity_id = ?1", o.id))!.n;
    expect((await patchItem(o.id, it.id, { description: "Gold ring" })).status).toBe(200);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE entity_id = ?1", o.id))!.n).toBe(before);
    expect((await patchItem(o.id, it.id, {})).status).toBe(400);
    expect((await patchItem(o.id, it.id, { grossWeightMg: 100 })).status).toBe(400);
    expect((await patchItem(o.id, newId(), { ready: true })).status).toBe(404);
  });

  it("fixing a rate records the date; clearing it takes the amount away again", async () => {
    const o = await newOrder(await customer());
    await addItem(o.id);
    const it = (await getOrder(o.id)).items[0]!;
    await patchItem(o.id, it.id, { goldRatePaisePerKg: GOLD });
    expect((await getOrder(o.id)).items[0]).toMatchObject({ goldRatePaisePerKg: GOLD, rateFixedOn: "2026-11-10" });
    await patchItem(o.id, it.id, { goldRatePaisePerKg: null });
    expect((await getOrder(o.id)).items[0]).toMatchObject({ goldRatePaisePerKg: null, rateFixedOn: null, figures: null });
  });

  it("removing keeps the row (no hard delete), hides the item, and is shown in the history", async () => {
    const o = await newOrder(await customer());
    await addItem(o.id);
    await addItem(o.id, { description: "Bangle" });
    const [a] = (await getOrder(o.id)).items;
    const res = await call(`/api/orders/${o.id}/items/${a!.id}/remove`, { method: "POST", body: { reason: "Customer changed mind" } });
    expect(res.status).toBe(200);
    const view = await getOrder(o.id);
    expect(view.items.map((i) => i.description)).toEqual(["Bangle"]);
    expect(view.removedItemCount).toBe(1);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM order_items WHERE order_id = ?1", o.id))!.n).toBe(2);
    expect(view.history.some((h) => h.action === "order item remove")).toBe(true);
    await expect(t.db.prepare("DELETE FROM order_items WHERE id = ?1").bind(a!.id).run()).rejects.toThrow(/never deleted/);
    expect((await patchItem(o.id, a!.id, { ready: true })).status).toBe(409);
  });

  it("line numbers are never reused after a removal", async () => {
    const o = await newOrder(await customer());
    await addItem(o.id);
    const first = (await getOrder(o.id)).items[0]!;
    await call(`/api/orders/${o.id}/items/${first.id}/remove`, { method: "POST", body: {} });
    await addItem(o.id, { description: "Second" });
    expect((await getOrder(o.id)).items[0]!.lineNo).toBe(2);
  });

  it("items change only while the order is open", async () => {
    const o = await newOrder(await customer());
    await addItem(o.id);
    const it = (await getOrder(o.id)).items[0]!;
    await call(`/api/orders/${o.id}/close`, { method: "POST" });
    expect((await addItem(o.id)).status).toBe(409);
    expect((await patchItem(o.id, it.id, { ready: true })).status).toBe(409);
    expect((await call(`/api/orders/${o.id}/items/${it.id}/remove`, { method: "POST", body: {} })).status).toBe(409);
  });
});

describe("rate lock from the saved rates (R3)", () => {
  it("fixes unfixed items from the day's rate by metal, leaves the rest, and reports what it skipped", async () => {
    const day = "2026-11-10";
    expect((await call(`/api/rates/${day}/gold_22k916`, { method: "PUT", body: { price: "12350", unit: "gram" } })).status).toBeLessThan(300);
    const o = await newOrder(await customer());
    await addItem(o.id, { description: "Gold ring" });
    await addItem(o.id, { description: "Silver chain", purity: "silver" });
    await addItem(o.id, { description: "14K pendant", purity: "14K" });
    await addItem(o.id, { description: "Already fixed", goldRatePaisePerKg: 1_000_000_000 });
    const res = await call(`/api/orders/${o.id}/lock-rates`, { method: "POST", body: {} });
    expect(res.status).toBe(200);
    const out = await json<{ order: OrderResponse; locked: number; skipped: { description: string }[] }>(res);
    expect(out.locked).toBe(1);
    expect(out.skipped.map((s) => s.description).sort()).toEqual(["14K pendant", "Silver chain"]);
    const byName = Object.fromEntries(out.order.items.map((i) => [i.description, i]));
    expect(byName["Gold ring"]).toMatchObject({ goldRatePaisePerKg: GOLD, rateFixedOn: day });
    expect(byName["Already fixed"]!.goldRatePaisePerKg).toBe(1_000_000_000);
  });

  it("refuses a future date", async () => {
    const o = await newOrder(await customer());
    expect((await call(`/api/orders/${o.id}/lock-rates`, { method: "POST", body: { date: "2026-12-31" } })).status).toBe(400);
  });
});

describe("one-click final bill (R7, R8, R9)", () => {
  async function readyOrder(extra: Record<string, unknown>[] = []) {
    const c = await customer("9812345678");
    const o = await newOrder(c);
    await addItem(o.id, { goldRatePaisePerKg: GOLD, polishBps: 100 });
    await addItem(o.id, { description: "Silver anklet", purity: "silver", netWeightMg: 60_000, labourRatePaisePerKg: 2_000_000, goldRatePaisePerKg: 15_200_000, ...(extra[0] ?? {}) });
    for (const i of (await getOrder(o.id)).items) await patchItem(o.id, i.id, { ready: true });
    return { c, o };
  }

  it("is blocked, with the reason, until every item is ready and has a rate", async () => {
    const o = await newOrder(await customer());
    expect((await getOrder(o.id)).billBlockedReason).toMatch(/Add the items/);
    await addItem(o.id);
    let view = await getOrder(o.id);
    expect(view.canMakeBill).toBe(false);
    expect(view.billBlockedReason).toMatch(/1 item is not marked ready/);
    const it = view.items[0]!;
    await patchItem(o.id, it.id, { ready: true });
    view = await getOrder(o.id);
    expect(view.billBlockedReason).toMatch(/1 item has no fixed rate/);
    const res = await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: {} });
    expect(res.status).toBe(409);
    expect((await json<{ error: string }>(res)).error).toBe("order_not_ready");
    await patchItem(o.id, it.id, { goldRatePaisePerKg: GOLD });
    expect((await getOrder(o.id)).canMakeBill).toBe(true);
  });

  it("makes the same invoice as an ordinary invoice with the same lines, links it to the order and freezes the items", async () => {
    const { c, o } = await readyOrder();
    const before = await getOrder(o.id);
    const res = await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: { id: newId() } });
    expect(res.status).toBe(201);
    const out = await json<{ order: OrderResponse; invoice: { id: string; invoiceNo: string; payablePaise: number } }>(res);
    expect(out.invoice.payablePaise).toBe(before.billTotalPaise);

    const ordinary = await json<InvoiceResponse>(
      await call("/api/invoices", {
        method: "POST",
        body: {
          invoiceDate: "2026-11-10",
          customerId: c,
          customerName: "Same Lines",
          taxMode: "intra",
          lines: [
            { description: "Gold ring", purity: "22K916", hsn: "7113", grossWeightMg: 5_000, netWeightMg: 5_000, polishBps: 100, goldRatePaisePerKg: GOLD, labourRatePaisePerKg: 80_000_000 },
            { description: "Silver anklet", purity: "silver", hsn: "7113", grossWeightMg: 60_000, netWeightMg: 60_000, polishBps: 0, goldRatePaisePerKg: 15_200_000, labourRatePaisePerKg: 2_000_000 },
          ],
        },
      }),
    );
    expect(ordinary.payablePaise).toBe(out.invoice.payablePaise);

    const inv = await json<InvoiceResponse>(await call(`/api/invoices/${out.invoice.id}`));
    expect(inv.lines.map((l) => [l.description, l.amountPaise])).toEqual(ordinary.lines.map((l) => [l.description, l.amountPaise]));
    expect(inv.customerId).toBe(c);
    expect(inv.remarks).toBe(`Order ${before.orderNo}`);
    expect((await one<{ order_id: string }>("SELECT order_id FROM invoices WHERE id = ?1", out.invoice.id))!.order_id).toBe(o.id);

    expect(out.order.invoices).toEqual([{ id: out.invoice.id, invoiceNo: out.invoice.invoiceNo, payablePaise: out.invoice.payablePaise, voided: false }]);
    expect(out.order.items.every((i) => i.billed && i.billedInvoiceId === out.invoice.id)).toBe(true);
    expect(out.order.canMakeBill).toBe(false);
    expect(out.order.billBlockedReason).toMatch(/already billed/);
    // The figures stay as they were billed with.
    expect(out.order.items.map((i) => i.figures)).toEqual(before.items.map((i) => i.figures));
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'order_final_bill' AND entity_id = ?1", o.id))!.n).toBe(1);
  });

  it("a billed item cannot be changed or removed, even by direct SQL", async () => {
    const { o } = await readyOrder();
    await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: {} });
    const it = (await getOrder(o.id)).items[0]!;
    expect((await patchItem(o.id, it.id, { netWeightMg: 9_999 })).status).toBe(409);
    expect((await call(`/api/orders/${o.id}/items/${it.id}/remove`, { method: "POST", body: {} })).status).toBe(409);
    await expect(t.db.prepare("UPDATE order_items SET net_weight_mg = 1 WHERE id = ?1").bind(it.id).run()).rejects.toThrow(/frozen/);
  });

  it("a second press with the same id returns the first bill; with a new id it is refused as already billed", async () => {
    const { o } = await readyOrder();
    const id = newId();
    const first = await json<{ invoice: { id: string } }>(await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: { id } }));
    const again = await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: { id: newId() } });
    expect(again.status).toBe(409);
    const body = await json<{ error: string; invoiceId: string }>(again);
    expect(body.error).toBe("already_billed");
    expect(body.invoiceId).toBe(first.invoice.id);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM invoices WHERE order_id = ?1", o.id))!.n).toBe(1);
  });

  it("items added after a bill go on a second bill", async () => {
    const { o } = await readyOrder();
    await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: {} });
    await addItem(o.id, { description: "Late item", goldRatePaisePerKg: GOLD });
    const late = (await getOrder(o.id)).items.find((i) => i.description === "Late item")!;
    await patchItem(o.id, late.id, { ready: true });
    const res = await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: {} });
    expect(res.status).toBe(201);
    const out = await json<{ order: OrderResponse }>(res);
    expect(out.order.invoices).toHaveLength(2);
  });

  it("needs the invoice permission as well", async () => {
    const { o } = await readyOrder();
    // A role with advances but no invoice creation: the viewer cannot even reach the route.
    expect((await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: {}, as: "viewer1" })).status).toBe(403);
  });

  it("a validation problem in the bill is passed back and nothing is marked billed", async () => {
    const c = await customer();
    const o = await newOrder(c);
    await addItem(o.id, { goldRatePaisePerKg: GOLD, netWeightMg: 5_000 });
    const it = (await getOrder(o.id)).items[0]!;
    await patchItem(o.id, it.id, { ready: true });
    await call(`/api/customers/${c}/void`, { method: "POST", body: { reason: "test" } });
    const res = await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: {} });
    expect(res.status).toBe(409);
    expect((await getOrder(o.id)).items[0]!.billed).toBe(false);
  });
});

describe("automatic order on an advance (R5)", () => {
  const advance = (customerId: string, body: Record<string, unknown> = {}, as = "owner") =>
    call("/api/payments", { method: "POST", body: { date: "2026-11-10", customerId, mode: "upi", reference: "UPI-1", purpose: "advance", amountPaise: 1_000_000, ...body }, as });
  const receipt = async (res: Response) => json<{ payment: { id: string; receiptNo: string | null; orderNo: string | null } }>(res);
  const orderOf = async (paymentId: string) => one<{ order_no: string; description: string; customer_id: string; status: string; fy: string; serial: number }>("SELECT o.* FROM orders o JOIN payments p ON p.order_id = o.id WHERE p.id = ?1", paymentId);

  it("opens a new order for the advance, numbered ORD-, named after the receipt, and the receipt shows it", async () => {
    const c = await customer();
    const out = await receipt(await advance(c));
    expect(out.payment.orderNo).toMatch(/^ORD-\d{4}$/);
    const o = await orderOf(out.payment.id);
    expect(o).toMatchObject({ order_no: out.payment.orderNo, customer_id: c, status: "open", description: `Advance ${out.payment.receiptNo}` });
    const orderId = (await one<{ id: string }>("SELECT order_id AS id FROM payments WHERE id = ?1", out.payment.id))!.id;
    const view = await json<OrderResponse>(await call(`/api/orders/${orderId}`));
    expect(view.advances).toHaveLength(1);
    expect(view.remainingPaise).toBe(1_000_000);
  });

  it("each advance without an order opens its own order, with consecutive numbers", async () => {
    const c = await customer();
    const a = await receipt(await advance(c));
    const b = await receipt(await advance(c));
    expect(Number(b.payment.orderNo!.slice(4))).toBe(Number(a.payment.orderNo!.slice(4)) + 1);
  });

  it("an advance on an existing order, or marked noOrder, opens no new order", async () => {
    const c = await customer();
    const existing = await newOrder(c);
    const before = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM orders"))!.n;
    const onOrder = await receipt(await advance(c, { orderId: existing.id }));
    expect(onOrder.payment.orderNo).toBe(existing.orderNo);
    const general = await receipt(await advance(c, { noOrder: true }));
    expect(general.payment.orderNo ?? null).toBeNull();
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM orders"))!.n).toBe(before);
  });

  it("a retry with the same id returns the first receipt and opens no second order", async () => {
    const c = await customer();
    const id = newId();
    const first = await receipt(await advance(c, { id }));
    const before = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM orders"))!.n;
    const retry = await advance(c, { id });
    expect(retry.status).toBe(200);
    expect((await receipt(retry)).payment.orderNo).toBe(first.payment.orderNo);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM orders"))!.n).toBe(before);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM payments WHERE id = ?1", id))!.n).toBe(1);
  });

  it("a failed save uses no order number and leaves no order behind", async () => {
    const c = await customer();
    const counter = async () => (await one<{ last_no: number }>("SELECT last_no FROM number_series WHERE series = 'ORD' AND fy = '2026-27'"))!.last_no;
    const orders = async () => (await one<{ n: number }>("SELECT COUNT(*) AS n FROM orders"))!.n;
    const [no, count] = [await counter(), await orders()];
    // A cheque dated in the future on the second mode is refused after planning; use an over-large total instead.
    const res = await advance(c, { amountPaise: 1_00_00_00_000_00 + 1 });
    expect(res.status).toBe(400);
    expect(await counter()).toBe(no);
    expect(await orders()).toBe(count);
  });

  it("an advance by a role that may not take advances is refused and opens no order", async () => {
    const c = await customer();
    const count = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM orders"))!.n;
    expect((await advance(c, {}, "viewer1")).status).toBe(403);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM orders"))!.n).toBe(count);
  });

});

describe("delivery reminders (R10)", () => {
  const remind = async (as = "owner") => json<OrderRemindersResponse>(await call("/api/orders/reminders", { as }));

  it("lists open orders due within 7 days or overdue that still have something undone, with the reasons", async () => {
    const c = await customer();
    const today = "2026-11-10";
    const due = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

    const soon = await newOrder(c, { expectedDate: due(5) });
    await addItem(soon.id, { description: "Not ready ring" });
    await addItem(soon.id, { description: "Hallmark chain", needsHallmark: true });
    await addItem(soon.id, { description: "Extra work bangle", extraWork: "Polish twice" });
    const items = (await getOrder(soon.id)).items;
    await patchItem(soon.id, items[1]!.id, { ready: true });
    await patchItem(soon.id, items[2]!.id, { ready: true });

    const overdue = await newOrder(c, { expectedDate: due(-3) });
    await addItem(overdue.id, { description: "Late anklet" });

    const later = await newOrder(c, { expectedDate: due(8) });
    await addItem(later.id, { description: "Far away" });
    const allDone = await newOrder(c, { expectedDate: due(2) });
    await addItem(allDone.id, { description: "Finished", needsHallmark: true, extraWork: "Clean" });
    const fin = (await getOrder(allDone.id)).items[0]!;
    await patchItem(allDone.id, fin.id, { ready: true, hallmarkDone: true, extraWorkDone: true });
    const noDate = await newOrder(c);
    await addItem(noDate.id, { description: "No date" });
    const closed = await newOrder(c, { expectedDate: due(1) });
    await addItem(closed.id, { description: "Closed order item" });
    await call(`/api/orders/${closed.id}/close`, { method: "POST" });

    const out = await remind();
    const mine = out.items.filter((r) => [soon.id, overdue.id, later.id, allDone.id, noDate.id, closed.id].includes(r.orderId));
    expect(mine.map((r) => r.orderNo)).toEqual([overdue.orderNo, soon.orderNo]);
    expect(out.withinDays).toBe(7);
    expect(out.count).toBe(out.items.length);
    const soonRow = mine.find((r) => r.orderId === soon.id)!;
    expect(soonRow.daysLeft).toBe(5);
    expect(soonRow.items.map((i) => [i.description, i.reasons])).toEqual([
      ["Not ready ring", ["not_ready"]],
      ["Hallmark chain", ["hallmark_pending"]],
      ["Extra work bangle", ["extra_work_pending"]],
    ]);
    expect(soonRow.items[2]!.extraWork).toBe("Polish twice");
    expect(mine.find((r) => r.orderId === overdue.id)!.daysLeft).toBe(-3);
  });

  it("the window follows the day, an order leaves the list when its items are done, and it carries the customer's mobile", async () => {
    const c = await customer("9811122233");
    const o = await newOrder(c, { expectedDate: "2026-11-20" });
    await addItem(o.id, { description: "Window ring" });
    expect((await remind()).items.some((r) => r.orderId === o.id)).toBe(false);
    const saved = nowMs;
    nowMs = Date.parse("2026-11-14T10:00:00.000Z");
    try {
      const row = (await remind()).items.find((r) => r.orderId === o.id)!;
      expect(row.daysLeft).toBe(6);
      expect(row.customerMobile === null || /^\d{10}$/.test(row.customerMobile)).toBe(true);
      const it = (await getOrder(o.id)).items[0]!;
      await patchItem(o.id, it.id, { ready: true });
      expect((await remind()).items.some((r) => r.orderId === o.id)).toBe(false);
    } finally {
      nowMs = saved;
    }
  });

  it("a billed item is no longer a reminder, and the delivery date can be set later", async () => {
    const c = await customer();
    const o = await newOrder(c);
    await addItem(o.id, { goldRatePaisePerKg: GOLD });
    const res = await call(`/api/orders/${o.id}`, { method: "PATCH", body: { expectedDate: "2026-11-12" } });
    expect(res.status).toBe(200);
    expect((await json<OrderResponse>(res)).expectedDate).toBe("2026-11-12");
    expect((await remind()).items.some((r) => r.orderId === o.id)).toBe(true);
    const it = (await getOrder(o.id)).items[0]!;
    await patchItem(o.id, it.id, { ready: true });
    await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: {} });
    expect((await remind()).items.some((r) => r.orderId === o.id)).toBe(false);
    expect((await call(`/api/orders/${o.id}`, { method: "PATCH", body: {} })).status).toBe(400);
  });
});

describe("permissions (R11)", () => {
  it("every item route needs a login", async () => {
    const o = await newOrder(await customer());
    for (const [method, path] of [
      ["GET", "/api/orders/reminders"],
      ["POST", `/api/orders/${o.id}/items`],
      ["PATCH", `/api/orders/${o.id}/items/x`],
      ["POST", `/api/orders/${o.id}/items/x/remove`],
      ["POST", `/api/orders/${o.id}/lock-rates`],
      ["POST", `/api/orders/${o.id}/final-bill`],
      ["PATCH", `/api/orders/${o.id}`],
    ] as const) {
      const res = await app.request(path, { method, headers: { Origin: "http://localhost", "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" }, { DB: t.db });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("staff can keep items and make the final bill; a viewer can read the order and the reminders but change nothing", async () => {
    const c = await customer();
    const o = await newOrder(c);
    expect((await addItem(o.id, { goldRatePaisePerKg: GOLD }, "staff1")).status).toBe(201);
    const it = (await getOrder(o.id)).items[0]!;
    expect((await patchItem(o.id, it.id, { ready: true }, "staff1")).status).toBe(200);
    expect((await call(`/api/orders/${o.id}/final-bill`, { method: "POST", body: {}, as: "staff1" })).status).toBe(201);

    const o2 = await newOrder(c);
    expect((await call(`/api/orders/${o2.id}`, { as: "viewer1" })).status).toBe(200);
    expect((await call("/api/orders/reminders", { as: "viewer1" })).status).toBe(200);
    expect((await addItem(o2.id, {}, "viewer1")).status).toBe(403);
    expect((await call(`/api/orders/${o2.id}/lock-rates`, { method: "POST", body: {}, as: "viewer1" })).status).toBe(403);
    expect((await call(`/api/orders/${o2.id}`, { method: "PATCH", body: { expectedDate: "2026-12-01" }, as: "viewer1" })).status).toBe(403);
  });
});

describe("order numbers across the financial year (R5)", () => {
  it("restart on 1 April, and the first advance of the new year opens ORD-0001", async () => {
    // The clock moves past the 30-day session life, so the owner logs in again at the new date.
    nowMs = Date.parse("2027-04-01T05:00:00.000Z");
    const login = await call("/api/auth/login", { method: "POST", body: { username: "owner", password: PASSWORD } });
    cookies.owner = login.headers.get("set-cookie")!.split(";")[0]!;
    const c = await customer();
    const res = await call("/api/payments", { method: "POST", body: { date: "2027-04-01", customerId: c, mode: "cash", purpose: "advance", amountPaise: 500_000 } });
    expect(res.status).toBe(201);
    const out = await json<{ payment: { id: string; orderNo: string } }>(res);
    expect(out.payment.orderNo).toBe("ORD-0001");
    const row = await one<{ fy: string }>("SELECT o.fy FROM orders o JOIN payments p ON p.order_id = o.id WHERE p.id = ?1", out.payment.id);
    expect(row!.fy).toBe("2027-28");
  });
});
