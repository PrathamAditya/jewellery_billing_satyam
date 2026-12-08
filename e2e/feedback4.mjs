// Showroom feedback of 5 Dec 2026, in a real browser against the local Worker:
// average-rate calculator, item-wise reverse calculation, write-off of a short payment, refund with voucher, credit note
// print design, quick-create page and WhatsApp links.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const S = process.argv[2] ?? "e2e/screenshots";
const B = process.env.BASE_URL ?? "http://localhost:8799";
const PASSWORD = process.env.OWNER_PASSWORD ?? "throwaway-local-pass-1";
mkdirSync(S, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => m.type() === "error" && !/40[0-9]|409/.test(m.text()) && errors.push("console: " + m.text()));
const ok = (cond, msg) => {
  console.log((cond ? "PASS " : "FAIL ") + msg);
  if (!cond) process.exitCode = 1;
};
const flat = (t) => t.replace(/\s+/g, " ");
const uniq = Date.now().toString().slice(-6);
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const api = (method, path, body) =>
  page.evaluate(
    async ({ method, path, body }) => {
      const res = await fetch(path, { method, headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
    { method, path, body },
  );
const line = (netMg, ratePaisePerKg, description = "Gold Chain") => ({ description, purity: "silver", hsn: "7113", grossWeightMg: netMg, netWeightMg: netMg, polishBps: 0, goldRatePaisePerKg: ratePaisePerKg, labourRatePaisePerKg: 0 });

await page.goto(B);
await page.fill('input[autocomplete="username"]', "owner");
await page.fill('input[type="password"]', PASSWORD);
await page.click('button:has-text("Log in")');
await page.waitForSelector("text=Today's rates");

// ---- average rate: Satyam's own example
{
  await page.goto(`${B}/#/average-rate`);
  await page.waitForSelector("h1:has-text('Average rate')");
  await page.click('button:has-text("Add row")');
  await page.click('button:has-text("Add row")');
  const rows = [["20000", "20000"], ["25000", "40000"], ["18000", "35000"], ["80000", "115200"]];
  for (const [i, [a, r]] of rows.entries()) {
    await page.fill(`input[aria-label="Amount row ${i + 1}"]`, a);
    await page.fill(`input[aria-label="Rate row ${i + 1}"]`, r);
  }
  const t = flat(await page.locator('[aria-label="Average rate result"]').innerText());
  ok(t.includes("1,43,000.00") && /28\.33\d? g/.test(t), "average rate: total ₹1,43,000.00 over 28.33 g");
  ok(t.includes("₹5,047.65") && t.includes("₹50,476.50"), "average rate: ₹5,047.65 per gram and ₹50,476.50 per 10 g (his example)");
  await page.click('button[aria-label="Remove row 4"]');
  ok((await page.locator('input[aria-label="Amount row 4"]').count()) === 0, "average rate: a row can be removed");
}

// ---- reverse calculation is item-wise
{
  await page.goto(`${B}/#/calculator`);
  await page.waitForSelector("h1:has-text('Invoice calculator')");
  await page.fill('input[aria-label="Net g line 1"]', "50.000");
  await page.fill('input[aria-label="Gold rate line 1"]', "7000");
  await page.click('button:has-text("Add line")');
  await page.fill('input[aria-label="Net g line 2"]', "9.800");
  await page.click('button:has-text("Reverse calculation")');
  await page.selectOption('select[aria-label="Line for reverse calculation"]', "2");
  await page.fill('input[aria-label="Final amount for reverse calculation"]', "2,884");
  await page.click('button:has-text("Work it out")');
  const a = flat(await page.locator('section[aria-label="Reverse calculation"] [role="status"]').first().innerText());
  ok(/Line 2 then comes to exactly ₹2,884\.00/.test(a), "reverse: the amount typed is for line 2 alone, line 1 does not disturb it: " + a.slice(0, 110));
  await page.click('button:has-text("Use this on line 2")');
  const rate = Number((await page.locator('input[aria-label="Gold rate line 2"]').inputValue()).replace(/,/g, ""));
  ok(rate > 285 && rate < 286.5, `reverse: line 2 gets its own rate (${rate} per gram), line 1 stays at 7000`);
  ok((await page.locator('input[aria-label="Gold rate line 1"]').inputValue()).replace(/,/g, "") === "7000", "reverse: line 1 is untouched");
  ok(await page.locator('button[aria-label="Remove line 2"]:has-text("Remove line")').isVisible(), "a visible Remove line button on each line");
}

// ---- write-off of a short payment, and refund with voucher
const name = `Short Payer ${uniq}`;
const c = await api("POST", "/api/customers", { name });
const customerId = c.body.customer.id;
// 9.800 g at 285.72 is the paper bill (₹2,884.00); the customer pays 2,874: ₹10 short.
const inv = (await api("POST", "/api/invoices", { invoiceDate: today, customerId, customerName: name, taxMode: "intra", remarks: null, lines: [line(9_800, 28_572_000)] })).body;
ok(inv.payablePaise === 288_400, "the bill is ₹2,884.00");
await page.goto(`${B}/#/invoices/${inv.id}`);
await page.waitForSelector(`h1:has-text("${inv.invoiceNo}")`);
await page.click('button:has-text("Settlement")').catch(() => undefined);
await page.click('button:has-text("Receive payment")');
await page.fill('input[aria-label="Amount"], input[placeholder*="14,500"]', "2874").catch(() => undefined);
{
  const amountBox = page.locator('div[role="dialog"] input[inputmode="decimal"]').first();
  await amountBox.fill("2874");
}
await page.waitForSelector('input[aria-label="Write off the rest as a loss"]');
ok(true, "paying short shows the write-off checkbox");
ok(flat(await page.locator('div[role="dialog"]').innerText()).includes("₹10.00"), "it names the ₹10.00 that would be written off");
await page.check('input[aria-label="Write off the rest as a loss"]');
await page.click('div[role="dialog"] button:has-text("Save")');
await page.waitForSelector("text=Written off as loss");
const settlement = flat(await page.locator("body").innerText());
ok(/Balance due\s*₹0\.00/.test(settlement), "after paying 2,874 and writing off ₹10 the balance due is ₹0.00");
const after = (await api("GET", `/api/invoices/${inv.id}/settlement`)).body;
ok(after.balanceDuePaise === 0 && after.writeOffLines.length === 1 && after.writeOffLines[0].amountPaise === 1000, "the server agrees: nil due, one write-off of ₹10.00");
await page.screenshot({ path: `${S}/feedback4-writeoff.png`, fullPage: true });
// the printed back page carries the write-off
await page.goto(`${B}/#/print/invoice/${inv.id}`);
await page.waitForFunction(() => document.querySelector(".print-stage")?.innerText.includes("Short Payment Written Off"), null, { timeout: 15000 }).then(() => ok(true, "the printed settlement page shows the short payment written off")).catch(() => ok(false, "the printed settlement page shows the short payment written off"));

// refund with voucher
const adv = (await api("POST", "/api/payments", { date: today, customerId, mode: "upi", reference: `R-${uniq}`, amountPaise: 500_000, purpose: "advance" })).body.payment;
await page.goto(`${B}/#/payments/${adv.id}`);
await page.waitForSelector(`h1:has-text("${adv.receiptNo}")`);
await page.click('button:has-text("Refund")');
await page.fill('input[aria-label="Refund amount"]', "1200");
await page.click('div[role="dialog"] button:has-text("Refund")');
await page.waitForSelector("text=Refund saved");
const refundRow = flat(await page.locator('section[aria-label="Refunds"]').innerText());
ok(/RFD-\d{4}/.test(refundRow) && refundRow.includes("₹1,200.00"), "the refund is listed with its number: " + refundRow.slice(0, 90));
await page.click('a:has-text("Print voucher")');
await page.waitForFunction(() => document.querySelector(".print-stage")?.innerText.includes("Refund Voucher"), null, { timeout: 15000 });
const voucher = flat(await page.locator(".print-stage").first().innerText());
ok(voucher.includes("1,200.00") && voucher.includes(adv.receiptNo) && voucher.includes(name), "the voucher shows the amount, the receipt and the customer");
await page.screenshot({ path: `${S}/feedback4-refund-voucher.png` });

// ---- credit note print has the invoice's design
const cn = await api("POST", "/api/credit-notes", { invoiceId: inv.id, cnDate: today, kind: "credit", reason: "Returned", lines: [{ invoiceLineNo: 1, taxablePaise: 100_000 }] });
const cnId = cn.body.id ?? cn.body.creditNote?.id;
ok(cn.status === 201 && !!cnId, "a credit note is made on the bill");
if (cnId) {
  await page.goto(`${B}/#/print/credit-note/${cnId}`);
  await page.waitForSelector(".print-stage .p-grand-total-card", { timeout: 15000 });
  ok((await page.locator(".print-stage .p-items, .print-stage .p-header").count()) >= 2, "the credit note prints in the invoice's design (same header and items table)");
  await page.screenshot({ path: `${S}/feedback4-credit-note.png` });
}

// ---- quick create
{
  await page.goto(`${B}/#/`);
  await page.waitForSelector("text=Today's rates");
  await page.click('a:has-text("+ New")');
  await page.waitForSelector("h1:has-text('Create a document')");
  for (const t of ["Invoice", "Payment or advance", "Old gold receipt", "Credit note", "Refund"]) ok((await page.locator(`h2:has-text("${t}")`).count()) >= 1, `quick create offers ${t}`);
  await page.fill('input[aria-label="Find the invoice"]', inv.invoiceNo);
  await page.locator(`button:has-text("${inv.invoiceNo}")`).first().click();
  await page.waitForSelector('div[role="dialog"]');
  ok(true, "choosing the invoice opens its credit note dialog straight away");
  await page.goto(`${B}/#/new`);
  await page.fill('input[aria-label="Find the payment"]', adv.receiptNo);
  await page.locator(`button:has-text("${adv.receiptNo}")`).first().click();
  await page.waitForSelector('input[aria-label="Refund amount"]');
  ok(true, "choosing the payment opens its refund dialog straight away");
  await page.goto(`${B}/#/new`);
  await page.click('button:has-text("Receive payment")');
  await page.waitForSelector('div[role="dialog"]');
  ok(true, "Receive payment opens the receive dialog straight away");
}

// ---- WhatsApp with a typed number (nothing saved)
{
  await page.goto(`${B}/#/invoices/new`);
  await page.waitForSelector("text=Customer name");
  ok((await page.locator('a:has-text("Message on WhatsApp")').count()) === 0, "no WhatsApp link until a valid number is typed");
  await page.fill('input[inputmode="tel"]', "98765 43210");
  const href = await page.locator('a:has-text("Message on WhatsApp")').getAttribute("href");
  ok(href === "https://wa.me/919876543210?text=Namaste%2C", "a typed number gives a WhatsApp link without saving a customer: " + href);
}

ok(errors.length === 0, "no browser errors" + (errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""));
await browser.close();
