// Spec 016b: order items, rate lock, one-click final bill, automatic order on an advance, reminders, WhatsApp.
// Run against a local Worker on its own port:  BASE_URL=http://localhost:8802 node e2e/orders2.mjs
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const S = process.argv[2] ?? "e2e/screenshots";
const B = process.env.BASE_URL ?? "http://localhost:8802";
const PASSWORD = process.env.OWNER_PASSWORD ?? "throwaway-local-pass-1";
mkdirSync(S, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => m.type() === "error" && !/40[0-9]/.test(m.text()) && errors.push("console: " + m.text()));
const ok = (cond, msg) => {
  console.log((cond ? "PASS " : "FAIL ") + msg);
  if (!cond) process.exitCode = 1;
};
const api = (method, path, body) =>
  page.evaluate(async ([method, path, body]) => {
    const res = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }, [method, path, body]);

await page.goto(B);
await page.fill('input[autocomplete="username"]', "owner");
await page.fill('input[type="password"]', PASSWORD);
await page.click('button:has-text("Log in")');
await page.waitForSelector("text=Today's rates");

const uniq = Date.now().toString().slice(-6);
const name = `Item Order ${uniq}`;
const today = await page.evaluate(() => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));
const inDays = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

// Rates for today, a customer with a saved mobile, an order due in 3 days.
await api("PUT", `/api/rates/${today}/gold_22k916`, { price: "12350", unit: "gram" });
const cust = await api("POST", "/api/customers", { name, mobile: "9876543210" });
const customerId = cust.body.customer.id;
const created = await api("POST", "/api/orders", { customerId, description: `Bridal set ${uniq}`, expectedDate: inDays(3) });
const orderId = created.body.id;
const orderNo = created.body.orderNo;
ok(created.status === 201, "order created as " + orderNo);

// ---- items ----
await page.goto(`${B}/#/orders/${orderId}`);
await page.waitForSelector("h2:has-text('Items')");
ok(await page.locator("text=No items yet").count() === 1, "a new order has no items");

async function addItem(desc, net, { labour = "800", gold = "", hallmark = false, extra = "" } = {}) {
  await page.click('button:has-text("Add item")');
  const d = page.locator('div[role="dialog"]');
  await d.locator('label:has-text("Item *") input').fill(desc);
  await d.locator('label:has-text("Net weight") input').fill(net);
  await d.locator('label:has-text("Labour per gram") input').fill(labour);
  if (gold) await d.locator('label:has-text("Gold rate per gram") input').fill(gold);
  if (hallmark) await d.locator('label:has-text("needs hallmarking") input').check();
  if (extra) await d.locator('label:has-text("Extra work") input').fill(extra);
  await d.locator('button:has-text("Save item")').click();
  await page.waitForSelector(`li[aria-label^="Item"]:has-text("${desc}")`);
}
await addItem("Gold ring", "5.000", { hallmark: true });
await addItem("Chain", "12.345", { extra: "Polish twice" });
await addItem("Throwaway", "1.000");
ok(await page.locator('li[aria-label^="Item"]').count() === 3, "three items listed");
ok((await page.locator('li[aria-label="Item 1"]').innerText()).includes("rate not fixed"), "an item without a rate shows its weight and 'rate not fixed'");

// Remove an item
await page.locator('li[aria-label="Item 3"] button:has-text("Remove")').click();
await page.locator('div[role="dialog"] button:has-text("Remove item")').click();
await page.waitForFunction(() => document.querySelectorAll('li[aria-label^="Item"]').length === 2);
ok(await page.locator("text=1 removed item is kept in the history").count() === 1, "the removed item is gone from the list but kept in the history");

// The bill cannot be made yet, and says why
ok(await page.locator('button:has-text("Make final bill")').isDisabled(), "Make final bill is disabled while items are not ready");
ok(await page.locator("text=2 of 2 items are not marked ready yet").count() >= 1, "the reason is shown");

// ---- rate lock from the day's saved rates ----
await page.click('button:has-text("Fix rate from today\'s rates")');
await page.waitForSelector("text=Rate fixed on 2 items");
const priced = await page.locator('li[aria-label="Item 1"]').innerText();
// The day's saved 22K rate may have been set by an earlier script in the shared local database, so read it back.
const dayRate = (await api("GET", "/api/rates/applicable")).body.rates.gold_22k916.pricePaisePerKg;
const perGram = (dayRate / 100_000).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
ok(priced.includes(`Gold ₹${perGram} per g`), `the saved 22K rate (₹${perGram} per g) was fixed on the item`);
const ring = await api("GET", `/api/orders/${orderId}`);
const ringAmount = ring.body.items[0].figures.payablePaise;
ok(priced.includes("₹" + (ringAmount / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })), "the item shows its amount with GST from the server's figures");
ok(ring.body.billTotalPaise > 0, "the order shows one bill total for all items");
await page.screenshot({ path: `${S}/orders2-items.png`, fullPage: true });

// ---- reminders (due in 3 days, items not ready) ----
await page.goto(`${B}/#/`);
await page.waitForSelector("section[aria-label='Delivery reminders']");
ok(await page.locator(`section[aria-label='Delivery reminders'] a:has-text("${orderNo}")`).count() === 1, "Home lists the order as a delivery due soon");
const panel = await page.locator("section[aria-label='Delivery reminders']").innerText();
ok(panel.includes("Gold ring: not ready, hallmark pending") && panel.includes("Chain: not ready, extra work pending (Polish twice)"), "the reminder says what is pending on each item");
await page.waitForSelector("nav a:has-text('Orders') span[aria-label$='deliveries due soon']");
ok(await page.locator("nav a:has-text('Orders') span[aria-label$='deliveries due soon']").count() === 1, "the Orders link carries a count badge");
const wa = await page.locator(`section[aria-label='Delivery reminders'] a[aria-label^="Open WhatsApp"]`).first().getAttribute("href");
ok(wa.startsWith("https://wa.me/919876543210?text="), "the reminder has a WhatsApp link to the saved mobile");
await page.goto(`${B}/#/orders`);
await page.waitForSelector("section[aria-label='Delivery reminders']");
ok(true, "the Orders list shows the reminders at the top");

// ---- WhatsApp on the order page, including a number that is not saved ----
await page.goto(`${B}/#/orders/${orderId}`);
await page.waitForSelector("h2:has-text('Message the customer on WhatsApp')");
const box = page.locator("div[role='group'][aria-label^='WhatsApp message']");
ok((await box.locator("a[aria-label^='Open WhatsApp']").getAttribute("href")).includes("919876543210"), "WhatsApp starts with the saved mobile");
await box.locator("input[aria-label^='WhatsApp number']").fill("98140 11223");
ok((await box.locator("a[aria-label^='Open WhatsApp']").getAttribute("href")).startsWith("https://wa.me/919814011223"), "a typed number that is not saved opens WhatsApp for that number");
ok((await box.locator("textarea").inputValue()).includes(orderNo), "the message names the order");
await box.locator("input[aria-label^='WhatsApp number']").fill("123");
ok(await box.locator("a[aria-label^='Open WhatsApp']").count() === 0, "no WhatsApp link for a number that is not valid");

// ---- ready flags, then the one-click final bill ----
for (const n of [1, 2]) await page.locator(`li[aria-label="Item ${n}"] button:has-text("Mark ready")`).click();
await page.waitForFunction(() => document.querySelectorAll('li[aria-label^="Item"] button[aria-pressed="true"]').length >= 2);
ok(await page.locator('button:has-text("Make final bill")').isEnabled(), "Make final bill is enabled once every item is ready and priced");
await page.locator('li[aria-label="Item 1"] button:has-text("Hallmark pending")').click();
await page.locator('li[aria-label="Item 2"] button:has-text("Extra work: Polish twice")').click();
await page.waitForSelector("text=Hallmark done");
await page.goto(`${B}/#/`);
await page.waitForTimeout(800);
ok(await page.locator("section[aria-label='Delivery reminders']").count() === 0, "the reminder goes away when everything is ready, hallmarked and done");

await page.goto(`${B}/#/orders/${orderId}`);
await page.waitForSelector('button:has-text("Make final bill")');
const total = (await page.locator("text=Final bill total").locator("..").locator("strong").innerText()).trim();
await page.click('button:has-text("Make final bill")');
await page.waitForFunction(() => /INV-/.test(document.querySelector("h1")?.innerText ?? ""), null, { timeout: 20000 });
ok(true, "one click made the bill and opened it");
ok((await page.locator("body").innerText()).includes(total), `the bill total is the order's bill total ${total}`);
await page.screenshot({ path: `${S}/orders2-bill.png`, fullPage: true });
await page.goto(`${B}/#/orders/${orderId}`);
await page.waitForSelector("text=Bills from this order");
ok(await page.locator('li[aria-label="Item 1"]:has-text("billed")').count() === 1, "the items now say billed");
ok(await page.locator('li[aria-label="Item 1"] button:has-text("Remove")').count() === 0, "a billed item cannot be removed");

// ---- an advance with no order opens one automatically ----
const name2 = `Auto Order ${uniq}`;
const c2 = await api("POST", "/api/customers", { name: name2 });
await page.goto(`${B}/#/payments`);
await page.click('button:has-text("Receive payment")');
const d = page.locator('div[role="dialog"]');
await d.locator('input[aria-label="Find customer"]').fill(name2);
await d.locator(`[role="option"]:has-text("${name2}")`).first().click();
await page.waitForSelector("fieldset[aria-label='Order for this advance']");
ok(await d.locator('label:has-text("New order (automatic number)") input').isChecked(), "a new order is the default choice for an advance");
ok(await d.locator('label:has-text("No order (general advance)")').count() === 1, "a general advance with no order can be chosen");
await d.locator('input[placeholder="e.g. 14,500"]').fill("7,000");
await d.locator('button:has-text("Save payment")').click();
await page.waitForFunction(() => /PAY-/.test(document.querySelector("h1")?.innerText ?? ""), null, { timeout: 15000 });
const orders = await api("GET", `/api/orders?customerId=${c2.body.customer.id}`);
ok(orders.body.items.length === 1 && /^ORD-\d{4}$/.test(orders.body.items[0].orderNo), "the advance opened an order: " + orders.body.items[0]?.orderNo);
ok((await page.locator("body").innerText()).includes(orders.body.items[0].orderNo), "the receipt shows the order number");

// ---- phone: no sideways scroll on the order page ----
const phone = await browser.newContext({ viewport: { width: 390, height: 800 } });
const pp = await phone.newPage();
await pp.goto(B);
await pp.fill('input[autocomplete="username"]', "owner");
await pp.fill('input[type="password"]', PASSWORD);
await pp.click('button:has-text("Log in")');
await pp.waitForSelector("text=Today's rates");
await pp.goto(`${B}/#/orders/${orderId}`);
await pp.waitForSelector("h2:has-text('Items')");
ok(await pp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the order page does not scroll sideways on a phone");
await pp.screenshot({ path: `${S}/orders2-phone.png`, fullPage: true });
await phone.close();

ok(errors.length === 0, "no browser errors" + (errors.length ? ": " + errors.join(" | ") : ""));
await browser.close();
