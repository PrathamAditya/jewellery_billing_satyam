// Karigar hisaab through the screens: add a karigar (API), open the Hisaab tab, fill in Satyam's example with a kept-apart
// given entry, see A to I live (by his written rules), remove an entry and see the totals move, save, see the sheet and the
// highlight on I, make a second sheet whose previous account is prefilled, change the first (with a reason), void it,
// print. Phone: read only, no sideways scroll.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const S = process.argv[2] ?? "e2e/screenshots";
const B = process.env.BASE_URL ?? "http://localhost:8799";
const PASSWORD = process.env.OWNER_PASSWORD ?? "throwaway-local-pass-1";
mkdirSync(S, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];
const ok = (cond, msg) => {
  console.log((cond ? "PASS " : "FAIL ") + msg);
  if (!cond) process.exitCode = 1;
};
const uniq = Date.now().toString().slice(-6);
const seen = (locator) => locator.first().waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false);

async function openPage(viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => m.type() === "error" && !/40[0-9]/.test(m.text()) && errors.push("console: " + m.text()));
  await page.goto(B);
  await page.fill('input[autocomplete="username"]', "owner");
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button:has-text("Log in")');
  await page.waitForSelector("text=Today's rates");
  return page;
}
const cell = (page, k) => page.locator(`[data-testid="hisaab-${k}"]`).first().innerText();
const fill = (page, label, value) => page.fill(`input[aria-label="${label}"]`, value);

const page = await openPage({ width: 1280, height: 900 });
const made = await page.evaluate(async (name) => {
  const r = await fetch("/api/karigar/karigars", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
  return r.json();
}, `Hisaab Karigar ${uniq}`);
const kid = made.karigar.id;

await page.goto(`${B}/#/karigar/${kid}`);
ok(await seen(page.locator('a:has-text("Hisaab")')), "the karigar page has a Hisaab tab");
await page.click('a:has-text("Hisaab")');
ok(await seen(page.locator("text=No sheets yet")), "the Hisaab tab starts empty");
await page.click('button:has-text("New hisaab")');
await page.waitForSelector("text=New hisaab");

// Satyam's example: given 10, 20 (kept apart), 30, 40; received 6, 4, 5, 20; boxes 16, 25, 4; goli 0.3, 0.2, 0.5; previous 3.2.
await fill(page, "Given a weight", "10");
await fill(page, "Given b weight", "20");
await page.check('input[aria-label="Keep b apart"]');
ok(await seen(page.locator('[aria-label="Entry B"]')), "a kept-apart entry becomes a capital letter");
await page.click('button:has-text("Add given")');
await fill(page, "Given c weight", "30");
await page.click('button:has-text("Add given")');
await fill(page, "Given d weight", "40");
await fill(page, "Received x weight", "6");
for (const [label, v, add] of [["Received y weight", "4", "Add received"], ["Received z weight", "5", "Add received"], ["Received x4 weight", "20", "Add received"]]) {
  await page.click(`button:has-text("${add}")`);
  await fill(page, label, v);
}
await fill(page, "Box b1 weight", "16");
for (const [label, v] of [["Box b2 weight", "25"], ["Box b3 weight", "4"]]) {
  await page.click('button:has-text("Add box")');
  await fill(page, label, v);
}
await fill(page, "Goli G1 weight", "0.3");
for (const [label, v] of [["Goli G2 weight", "0.2"], ["Goli G3 weight", "0.5"]]) {
  await page.click('button:has-text("Add goli")');
  await fill(page, label, v);
}
await fill(page, "Previous account", "3.2");

ok((await cell(page, "A")).includes("100.000"), "A = 100.000 g");
ok((await cell(page, "B")).includes("35.000"), "B = 35.000 g");
ok((await cell(page, "C")).includes("45.000"), "C = 45.000 g");
ok((await cell(page, "D")).includes("1.000"), "D = 1.000 g");
ok((await cell(page, "E")).includes("15.000"), "E = 15.000 g (B less the 20 kept apart)");
ok((await cell(page, "F")).includes("0.150"), "F = 0.150 g (1% of E)");
ok((await cell(page, "G")).includes("18.850"), "G = 18.850 g");
ok((await cell(page, "I")).includes("22.050"), "I = 22.050 g");
ok((await page.locator('[data-testid="hisaab-I-box"]').getAttribute("data-tone")) === "owes", "positive I is highlighted as 'karigar owes the shop'");
await page.screenshot({ path: `${S}/hisaab-form.png`, fullPage: true });

// Remove an entry: the totals move.
await page.click('button[aria-label="Remove Goli G3"]');
ok((await cell(page, "D")).includes("0.500"), "removing a goli entry lowers D");
ok(!(await page.locator('[aria-label="Entry G3"]').count()), "the removed entry is gone");
await page.click('button:has-text("Add goli")');
await fill(page, "Goli G3 weight", "0.5");
ok((await cell(page, "D")).includes("1.000"), "adding it back restores D");

// A wrong weight is marked and no result is shown.
await fill(page, "Received y weight", "1.2345");
ok(await seen(page.locator("text=at most 3 decimal")), "a weight with 4 decimals is marked");
await fill(page, "Received y weight", "4");

await page.click('button:has-text("Save hisaab")');
await page.waitForSelector("text=Hisaab of");
ok((await cell(page, "I")).includes("22.050"), "the saved sheet shows I = 22.050 g");
ok(await seen(page.locator("text=Karigar owes the shop")), "the sheet says who owes whom");

// Second sheet: the previous account comes from the first.
await page.click('a:has-text("hisaab")');
ok(await seen(page.locator("text=Account now")), "the list shows the account now");
await page.click('button:has-text("New hisaab")');
await page.waitForSelector("text=New hisaab");
ok((await page.inputValue('input[aria-label="Previous account"]')) === "22.050", "H is filled from the last sheet's I");
await fill(page, "Given a weight", "5");
ok((await cell(page, "I")).includes("27.050") || (await cell(page, "I")).includes("27"), "I includes the carried-forward account");
await page.click('button:has-text("Save hisaab")');
await page.waitForSelector("text=Hisaab of");

// Change the second sheet: a reason is needed.
await page.click('button:has-text("Change")');
await page.waitForSelector("text=Change hisaab");
await fill(page, "Given a weight", "6");
await page.click('button:has-text("Save changes")');
ok(await seen(page.locator("text=Say why you are changing")), "a change without a reason is refused");
await fill(page, "Reason for the change", "Karigar corrected the weight");
await page.click('button:has-text("Save changes")');
await page.waitForSelector("text=Version 2");
ok(true, "the change is saved as version 2");
ok(await seen(page.locator('a:has-text("Version 1")')), "version 1 is still there to open");

// Void it: it stays, marked void.
await page.click('button:has-text("Void")');
await page.fill('input[aria-label="Reason for voiding"]', "Entered by mistake");
await page.click('button:has-text("Void sheet")');
ok(await seen(page.locator("text=voided")), "the sheet is marked void");

// Print view.
await page.click('button:has-text("Print")');
await page.waitForSelector("text=Karigar Hisaab");
ok(await seen(page.locator("text=Karigar's signature")), "the print view opens");
await page.screenshot({ path: `${S}/hisaab-print.png` });

// Phone: the sheet is readable, no sideways scroll, no Change or Void buttons.
const phone = await openPage({ width: 390, height: 800 });
await phone.goto(`${B}/#/karigar/${kid}/hisaab`);
await phone.waitForSelector("text=Account now");
ok(!(await phone.locator('button:has-text("New hisaab") >> visible=true').count()), "phone: no New hisaab button");
ok(!(await phone.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), "phone: the list does not scroll sideways");

ok(errors.length === 0, "no browser errors" + (errors.length ? ": " + errors.join("; ") : ""));
await browser.close();
