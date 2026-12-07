import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newId, type SettlementResponse } from "@jewellery/shared";
import { createApp } from "../src/index";
import { hashPassword } from "../src/auth/password";
import { createTestDb } from "./helpers";

let t: Awaited<ReturnType<typeof createTestDb>>;
let nowMs = Date.parse("2026-11-01T10:00:00.000Z");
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
async function customer() {
  const res = await call("/api/customers", { method: "POST", body: { name: `Settle Person ${++n}` } });
  return ((await res.json()) as { customer: { id: string } }).customer.id;
}
/** The owner's sample invoice: 12.020 g gross, 10% polish, 22K916 at ₹15,150/g, 3% GST. Payable ₹2,06,323.00. */
async function sampleInvoice(c: string, date = "2026-02-03") {
  const res = await call("/api/invoices", {
    method: "POST",
    body: { invoiceDate: date, customerId: c, customerName: "Settle Person", taxMode: "intra", lines: [{ description: "Ring", purity: "22K916", hsn: "7113", grossWeightMg: 12_020, netWeightMg: 12_020, polishMg: 1_202, goldRatePaisePerKg: 1_515_000_000, labourRatePaisePerKg: 0, gstRateBps: 300 }] },
  });
  return (await res.json()) as { id: string; invoiceNo: string; payablePaise: number };
}
const pay = (body: Record<string, unknown>) => call("/api/payments", { method: "POST", body: { date: "2026-11-01", mode: "upi", reference: "TXN", ...body } });
const settle = async (id: string) => (await (await call(`/api/invoices/${id}/settlement`)).json()) as SettlementResponse;


const refund = (paymentId: string, body: Record<string, unknown>, as = "owner") => call(`/api/payments/${paymentId}/refunds`, { method: "POST", as, body: { date: "2026-11-01", mode: "cash", ...body } });
const advance = async (c: string, amountPaise: number) => ((await (await pay({ customerId: c, purpose: "advance", amountPaise })).json()) as { payment: { id: string } }).payment.id;

describe("refund numbers and vouchers (feedback 5 Dec 2026)", () => {
  it("every refund gets the next RFD number, restarting each 1 April", async () => {
    const c = await customer();
    const p = await advance(c, 50_000_00);
    const r1 = await refund(p, { amountPaise: 1_000_00, date: "2026-11-01" });
    expect(r1.status).toBe(201);
    const list1 = (await (await call(`/api/payments/${p}/refunds`)).json()) as { items: { id: string; refundNo: string | null }[] };
    expect(list1.items.map((i) => i.refundNo)).toEqual(["RFD-0001"]);
    // The year follows the refund's own date: 31 March is the old year, 1 April starts the next one (here: the year of 2026-27).
    await refund(p, { amountPaise: 500_00, date: "2026-03-31" });
    await refund(p, { amountPaise: 200_00, date: "2026-04-01" });
    const list2 = (await (await call(`/api/payments/${p}/refunds`)).json()) as { items: { refundNo: string | null }[] };
    expect(list2.items.map((i) => i.refundNo)).toEqual(["RFD-0001", "RFD-0001", "RFD-0002"]);
    const series = await one<{ n: number }>("SELECT COUNT(*) AS n FROM number_series WHERE series = 'RFD'");
    expect(series!.n).toBe(2);
  });

  it("a refused refund uses no number", async () => {
    const p = await advance(await customer(), 1_000_00);
    const before = (await one<{ last_no: number }>("SELECT last_no FROM number_series WHERE series = 'RFD' AND fy = '2026-27'"))!.last_no;
    expect((await refund(p, { amountPaise: 2_000_00 })).status).toBe(400);
    expect((await one<{ last_no: number }>("SELECT last_no FROM number_series WHERE series = 'RFD' AND fy = '2026-27'"))!.last_no).toBe(before);
  });

  it("an order cancelled with a refund numbers its refund rows too", async () => {
    const c = await customer();
    const o = (await (await call("/api/orders", { method: "POST", body: { customerId: c, description: "Ring order" } })).json()) as { id: string };
    await pay({ customerId: c, purpose: "advance", orderId: o.id, amountPaise: 8_000_00 });
    const res = await call(`/api/orders/${o.id}/cancel`, { method: "POST", body: { resolution: "refund", refundMode: "cash", refundDate: "2026-11-01" } });
    expect(res.status).toBe(200);
    const row = await one<{ refund_no: string | null }>("SELECT r.refund_no FROM payment_refunds r JOIN payments p ON p.id = r.payment_id WHERE p.order_id = ?1", o.id);
    expect(row!.refund_no).toMatch(/^RFD-\d{4}$/);
  });

  it("the voucher carries the refund, its receipt, the order and the customer; a reversed refund says so", async () => {
    const c = await customer();
    const p = await advance(c, 9_000_00);
    const made = (await (await refund(p, { amountPaise: 2_500_00, mode: "upi", reference: "UPI123", remarks: "Order cancelled" })).json()) as unknown;
    expect(made).toBeTruthy();
    const items = ((await (await call(`/api/payments/${p}/refunds`)).json()) as { items: { id: string }[] }).items;
    const v = (await (await call(`/api/refunds/${items[0]!.id}`)).json()) as { refundNo: string; amountPaise: number; mode: string; reference: string; receiptNo: string; customer: { name: string }; reversed: boolean };
    expect(v).toMatchObject({ amountPaise: 2_500_00, mode: "upi", reference: "UPI123", reversed: false });
    expect(v.refundNo).toMatch(/^RFD-/);
    expect(v.receiptNo).toMatch(/^PAY-/);
    expect(v.customer.name).toMatch(/^Settle Person/);
    expect((await call(`/api/refunds/${items[0]!.id}/reverse`, { method: "POST", body: { reason: "Entered by mistake" } })).status).toBe(200);
    expect(((await (await call(`/api/refunds/${items[0]!.id}`)).json()) as { reversed: boolean }).reversed).toBe(true);
    expect((await call("/api/refunds/does-not-exist")).status).toBe(404);
  });

  it("viewers can read refunds, only refund-permission holders can make them", async () => {
    const p = await advance(await customer(), 3_000_00);
    expect((await refund(p, { amountPaise: 100_00 }, "staff1")).status).toBe(403);
    expect((await call(`/api/payments/${p}/refunds`, { as: "viewer1" })).status).toBe(200);
  });
});
