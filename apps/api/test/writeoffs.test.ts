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


const writeOff = (id: string, body: Record<string, unknown>, as = "owner") => call(`/api/invoices/${id}/writeoffs`, { method: "POST", as, body });

/** An invoice that comes to exactly Rs 98,010.00: 1 g of gold with the rate chosen so payable is round. */
async function invoiceOf(c: string, payableRupees: number) {
  // taxable x 1.03 rounded to the rupee. Find the rate by trying: silver at a rate per gram so that 1.000 g x rate x 1.03 hits the target.
  const base = Math.round((payableRupees * 100) / 1.03);
  const res = await call("/api/invoices", { method: "POST", body: { invoiceDate: "2026-11-01", customerId: c, customerName: "Short Payer", taxMode: "intra", lines: [{ description: "Chain", purity: "22K916", hsn: "7113", grossWeightMg: 10_000, netWeightMg: 10_000, polishMg: 0, goldRatePaisePerKg: base * 100, labourRatePaisePerKg: 0, gstRateBps: 300 }] } });
  return (await res.json()) as { id: string; payablePaise: number };
}

describe("write off a short payment as a loss (feedback 5 Dec 2026)", () => {
  it("98,010 due, 98,000 paid: Rs 10 written off, balance due is nil, outstanding is nil", async () => {
    const c = await customer();
    const inv = await invoiceOf(c, 98_010);
    expect(inv.payablePaise).toBe(98_010_00);
    expect((await pay({ customerId: c, purpose: "against_invoices", amountPaise: 98_000_00 })).status).toBe(201);
    let s = await settle(inv.id);
    expect(s.balanceDuePaise).toBe(10_00);
    const res = await writeOff(inv.id, { amountPaise: 10_00, reason: "Customer paid 98,000" });
    expect(res.status).toBe(201);
    s = await settle(inv.id);
    expect(s.balanceDuePaise).toBe(0);
    expect(s.receivedPaise).toBe(98_010_00);
    expect(s.writeOffLines.map((w) => w.amountPaise)).toEqual([10_00]);
    expect(s.autoNote.some((n) => n.includes("Short payment of ₹10.00 written off (Customer paid 98,000)"))).toBe(true);
    const totals = (await (await call("/api/ledger/outstanding?q=Short")).json()) as { items: { customerId: string }[] };
    expect(totals.items.find((r) => r.customerId === c)).toBeUndefined();
    const ledger = (await (await call(`/api/customers/${c}/ledger`)).json()) as { outstandingPaise: number };
    expect(ledger.outstandingPaise).toBe(0);
    const listed = (await (await call("/api/invoices?limit=50")).json()) as { items: { id: string; balanceDuePaise: number; paymentStatus: string }[] };
    expect(listed.items.find((i) => i.id === inv.id)).toMatchObject({ balanceDuePaise: 0, paymentStatus: "paid" });
    const audit = await one<{ n: number }>("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'invoice_writeoff' AND entity_id = ?1", inv.id);
    expect(audit!.n).toBe(1);
  });

  it("refuses more than the balance due, nothing due, a future date, and amounts above the cap", async () => {
    const c = await customer();
    const inv = await invoiceOf(c, 20_000);
    expect((await writeOff(inv.id, { amountPaise: 20_001_00 })).status).toBe(400);
    const big = await invoiceOf(await customer(), 60_000);
    expect(((await (await writeOff(big.id, { amountPaise: 5_001_00 })).json()) as { error: string }).error).toBe("too_large");
    expect(((await (await writeOff(inv.id, { amountPaise: 5_00, date: "2099-01-01" })).json()) as { error: string }).error).toBe("future_date");
    await pay({ customerId: c, purpose: "against_invoices", amountPaise: 20_000_00 });
    expect(((await (await writeOff(inv.id, { amountPaise: 1_00 })).json()) as { error: string }).error).toBe("nothing_due");
  });

  it("a retry with the same id gives the same write-off once; a different amount with that id is a conflict", async () => {
    const inv = await invoiceOf(await customer(), 30_000);
    const id = newId();
    expect((await writeOff(inv.id, { id, amountPaise: 7_00 })).status).toBe(201);
    expect((await writeOff(inv.id, { id, amountPaise: 7_00 })).status).toBe(200);
    expect((await writeOff(inv.id, { id, amountPaise: 8_00 })).status).toBe(409);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM invoice_writeoffs WHERE invoice_id = ?1", inv.id))!.n).toBe(1);
  });

  it("two write-offs together cannot pass the balance; reversing one makes that amount due again", async () => {
    const inv = await invoiceOf(await customer(), 40_000);
    await pay({ customerId: (await one<{ customer_id: string }>("SELECT customer_id FROM invoices WHERE id = ?1", inv.id))!.customer_id, purpose: "against_invoices", amountPaise: 39_990_00 });
    const first = (await (await writeOff(inv.id, { amountPaise: 6_00 })).json()) as { id: string };
    expect((await writeOff(inv.id, { amountPaise: 5_00 })).status).toBe(400);
    expect((await call(`/api/invoices/${inv.id}/writeoffs/${first.id}/reverse`, { method: "POST", body: { reason: "x" } })).status).toBe(400);
    const rev = await call(`/api/invoices/${inv.id}/writeoffs/${first.id}/reverse`, { method: "POST", body: { reason: "Customer will pay the rest" } });
    expect(rev.status).toBe(200);
    expect((await settle(inv.id)).balanceDuePaise).toBe(10_00);
    expect((await call(`/api/invoices/${inv.id}/writeoffs/${first.id}/reverse`, { method: "POST", body: { reason: "again please" } })).status).toBe(409);
    // the row stays, marked reversed
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM invoice_writeoffs WHERE id = ?1 AND reversed_at IS NOT NULL", first.id))!.n).toBe(1);
  });

  it("a write-off blocks voiding the invoice until it is reversed; the database never deletes one", async () => {
    const inv = await invoiceOf(await customer(), 15_000);
    const w = (await (await writeOff(inv.id, { amountPaise: 3_00 })).json()) as { id: string };
    const v = await call(`/api/invoices/${inv.id}/void`, { method: "POST", body: { reason: "Entered twice" } });
    expect(v.status).toBe(409);
    expect(((await v.json()) as { error: string }).error).toBe("has_writeoffs");
    await expect(t.db.prepare("DELETE FROM invoice_writeoffs WHERE id = ?1").bind(w.id).run()).rejects.toThrow(/never deleted/);
  });

  it("the customer ledger shows the write-off and ends at nil; the integrity checks stay clean", async () => {
    const c = await customer();
    const inv = await invoiceOf(c, 12_000);
    await pay({ customerId: c, purpose: "against_invoices", amountPaise: 11_995_00 });
    await writeOff(inv.id, { amountPaise: 5_00 });
    const ledger = (await (await call(`/api/customers/${c}/ledger`)).json()) as { outstandingPaise: number; entries: { type: string; creditPaise: number; outstandingAfterPaise: number }[] };
    const entry = ledger.entries.find((e) => e.type === "Written off");
    expect(entry).toMatchObject({ creditPaise: 5_00 });
    expect(ledger.entries[ledger.entries.length - 1]!.outstandingAfterPaise).toBe(0);
    expect(ledger.outstandingPaise).toBe(0);
    const checks = (await (await call("/api/integrity")).json()) as { ok: boolean; checks: { id: string; status: string }[] };
    expect(checks.checks.filter((k) => k.status === "fail").map((k) => k.id)).toEqual([]);
  });

  it("only people who may refund can write off; viewers and staff get 403", async () => {
    const inv = await invoiceOf(await customer(), 9_000);
    expect((await writeOff(inv.id, { amountPaise: 1_00 }, "viewer1")).status).toBe(403);
    expect((await writeOff(inv.id, { amountPaise: 1_00 }, "staff1")).status).toBe(403);
  });
});
