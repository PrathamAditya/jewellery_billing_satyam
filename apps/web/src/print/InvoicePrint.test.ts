import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { InvoiceResponse, SettlementResponse } from "@jewellery/shared";
import { InvoiceSheets } from "./InvoicePrint";
import type { Header } from "./common";

/** Spec 014 section 6, test type 1: the stored figures of the reference invoice print exactly. */

const header = {
  business: {
    legalName: "Baba Jewellers", tagline: "FINE GOLD", addressLines: [], city: "Nadaun", state: "Himachal Pradesh", stateCode: "02",
    pincode: "", gstin: "", pan: "", phones: [], email: "",
  },
  bank: { accountName: "", bankName: "", accountNo: "", ifsc: "", upiId: "" },
  texts: {
    invoiceTerms: ["Goods once sold are not returned."], declaration: "", invoiceNote: "GST note.", settlementNote: "Settlement note.",
    receiptFooter: "Receipt footer.", oldGoldSlogan: "Slogan.", copyLabels: ["SHOP COPY", "CUSTOMER COPY"],
  },
  limits: { cashWarningPaise: 20_000_000 },
  numbering: { prefixes: { INV: "INV", PAY: "PAY", OGP: "OGP", ORD: "ORD", CN: "CN" }, fyInNumber: false, padDigits: 4 },
  print: { showBisLogo: false, showMetalLine: true },
  logo: null,
} as unknown as Header;

function line(lineNo: number, extra: Record<string, unknown> = {}) {
  return {
    lineNo, description: `Item ${lineNo}`, purity: "22K916", hsn: "7113", grossWeightMg: 12345, netWeightMg: 12020, polishMg: 0,
    displayRatePaisePerGram: 1_515_000, amountPaise: 20_031_330, ...extra,
  };
}

/** Taxable ₹2,00,313.30, CGST and SGST ₹3,004.70 each, round-off +₹0.30, total ₹2,06,323.00. */
function invoice(lineCount: number, extra: Record<string, unknown> = {}) {
  return {
    invoiceNo: "INV-0001", invoiceDate: "2026-11-01", revisionNo: 1, voidedAt: null,
    customerName: "Test Customer", customerMobile: null, customerPan: null, customerAddress: null,
    lines: Array.from({ length: lineCount }, (_, i) => line(i + 1)),
    calc: {
      taxMode: "intra", taxablePaise: 20_031_330, taxPaise: 600_940, totalBeforeRoundOffPaise: 20_632_270, roundOffPaise: 30, payablePaise: 20_632_300,
      groups: [{ gstRateBps: 300, taxablePaise: 20_031_330, cgstPaise: 300_470, sgstPaise: 300_470, igstPaise: 0 }],
    },
    ...extra,
  } as unknown as InvoiceResponse;
}

const settlement = {
  invoice: { id: "x", invoiceNo: "INV-0001", invoiceDate: "2026-11-01", customerId: null, customerName: "Test Customer", voided: false },
  payablePaise: 20_632_300, receivedPaise: 1_700_000, balanceDuePaise: 18_932_300, advanceReference: "PAY-0001", autoNote: [], remarks: null,
  lines: [{ allocationId: "a", paymentId: "p", date: "2026-10-30", mode: "Cash", reference: "", type: "Advance", amountPaise: 1_700_000, paymentRemainingPaise: 0, receiptNo: "PAY-0001" }],
} as unknown as SettlementResponse;

const render = (inv: InvoiceResponse, s: SettlementResponse | null = settlement, duplexBlankBacks = false) =>
  renderToStaticMarkup(createElement(InvoiceSheets, { invoice: inv, settlement: s, header, copyLabel: "SHOP COPY", duplexBlankBacks }));
const pageCount = (html: string) => html.split('class="page"').length - 1;

describe("invoice print: reference figures", () => {
  it("prints the GST summary, round-off and total exactly as the reference invoice", () => {
    const html = render(invoice(1));
    for (const text of ["INV-0001", "2,00,313.30", "3,004.70", "+ ₹ 0.30", "2,06,323.00", "Rupees Two Lakh Six Thousand Three Hundred Twenty Three Only.", "CGST @ 1.5%", "SGST @ 1.5%"]) {
      expect(html, text).toContain(text);
    }
  });

  it("prints the settlement on the back: advance, old gold, and payment sections with balance due", () => {
    const rich = {
      ...settlement,
      lines: [
        { allocationId: "a1", paymentId: "p1", date: "2026-10-30", mode: "UPI", reference: "PAY-0001", type: "Advance", kind: "advance", amountPaise: 1_000_000, paymentRemainingPaise: 0, receiptNo: "PAY-0001", fromCustomer: null },
        { allocationId: "a2", paymentId: "p2", date: "2026-10-31", mode: "Old Gold", reference: "OGP-0001", type: "Old gold", kind: "old_gold", amountPaise: 500_000, paymentRemainingPaise: 0, receiptNo: null, fromCustomer: null },
        { allocationId: "a3", paymentId: "p3", date: "2026-11-01", mode: "Cash", reference: "PAY-0002", type: "Later payment", kind: "invoice_payment", amountPaise: 200_000, paymentRemainingPaise: 0, receiptNo: "PAY-0002", fromCustomer: null },
      ],
    } as unknown as SettlementResponse;
    const html = render(invoice(1), rich);
    expect(html).toContain("Settlement and Payment Record");
    expect(html).toContain("Advance");
    expect(html).toContain("Old Gold");
    expect(html).toContain("Payment");
    expect(html).toContain("10,000.00");
    expect(html).toContain("5,000.00");
    expect(html).toContain("2,000.00");
    expect(html).toContain("17,000.00");
    expect(html).toContain("1,89,323.00");
    expect(html).toContain("PAY-0001");
    expect(html).toContain("OGP-0001");
    expect(html).toContain("PAY-0002");
  });

  it("hides empty Advance Payments section, zero summary rows, and does not duplicate payment receipts into Advance Reference", () => {
    const noAdvance = {
      ...settlement,
      receivedPaise: 3_000_000,
      balanceDuePaise: 17_632_300,
      advanceReference: "PAY-0007, PAY-0007, PAY-0008",
      lines: [
        { allocationId: "o1", paymentId: "po1", date: "2026-11-26", mode: "Old Gold", reference: "OGP-0004", type: "Old gold", kind: "old_gold", amountPaise: 1_000_000, paymentRemainingPaise: 0, receiptNo: null, fromCustomer: null },
        { allocationId: "p1", paymentId: "pp1", date: "2026-11-26", mode: "Cash", reference: "PAY-0007", type: "Later payment", kind: "invoice_payment", amountPaise: 1_500_000, paymentRemainingPaise: 0, receiptNo: "PAY-0007", fromCustomer: null },
        { allocationId: "p2", paymentId: "pp2", date: "2026-11-26", mode: "UPI", reference: "PAY-0007", type: "Later payment", kind: "invoice_payment", amountPaise: 500_000, paymentRemainingPaise: 0, receiptNo: "PAY-0007", fromCustomer: null },
      ],
    } as unknown as SettlementResponse;
    const html = render(invoice(1), noAdvance);
    expect(html).toContain("Old Gold / Old Jewellery");
    expect(html).toContain("Payments Received");
    expect(html).not.toContain("Advance Payments");
    expect(html).not.toContain("Advance Reference");
    expect(html).not.toContain("Order / Job Reference");
    expect(html).not.toContain("Less: Advance Received");
    expect(html).not.toContain("Less: Credit Notes");
    expect(html).not.toContain("Less: Settlement Discounts");
    expect(html).not.toContain("PAY-0007, PAY-0007");
    expect(html).toContain("Payment Reference");
    expect(html).toContain("OGP-0004");
  });

  it("prints a written-off short payment on the back page, inside the received total", () => {
    const withWriteOff = {
      ...settlement,
      receivedPaise: 1_700_000 + 1_000,
      balanceDuePaise: 20_632_300 - 1_701_000,
      writeOffLines: [{ id: "w1", date: "2026-11-01", amountPaise: 1_000, reason: null, createdBy: "u" }],
    } as unknown as SettlementResponse;
    const html = render(invoice(1), withWriteOff);
    expect(html).toContain("Less: Short Payment Written Off");
    expect(html).toContain("10.00");
    expect(html).toContain("17,010.00");
    expect(render(invoice(1))).not.toContain("Written Off");
  });

  it("never prints internal fields: gold and labour rates are not in the markup", () => {
    const html = render(invoice(1, { lines: [line(1, { goldRatePaisePerKg: 99_999, labourRatePaisePerKg: 77_777 })] }));
    expect(html).not.toMatch(/Labour/i);
    expect(html).not.toContain("999.99");
    expect(html).not.toContain("777.77");
  });

  it("prints the metal line under each item and the VOID stamp only for a voided invoice", () => {
    expect(render(invoice(1))).toContain("Gold");
    expect(render(invoice(1))).not.toContain(">VOID<");
    expect(render(invoice(1, { voidedAt: "2026-11-02T10:00:00Z" }))).toContain(">VOID<");
  });
});

describe("invoice print: pages", () => {
  // Spec 014 R7 changed (feedback point 8): rows go on pages by their height, not 14 to a page, so a long bill is never cut off.
  it("a short bill (up to 8 lines) is one front and the settlement back", () => {
    expect(pageCount(render(invoice(1)))).toBe(2);
    expect(pageCount(render(invoice(8)))).toBe(2);
  });

  it.each([9, 14, 15, 28, 29, 50])("%i lines: every item is printed exactly once, in order, and nothing is lost", (n) => {
    const html = render(invoice(n));
    let at = -1;
    for (let i = 1; i <= n; i++) {
      const found = html.split(`>Item ${i}<`).length - 1;
      expect(found, `Item ${i}`).toBe(1);
      const where = html.indexOf(`>Item ${i}<`);
      expect(where).toBeGreaterThan(at);
      at = where;
    }
  });

  it.each([14, 29, 50])("%i lines: the totals are printed once, after the last item, and earlier sheets say they continue", (n) => {
    const html = render(invoice(n));
    expect(html.split("Total invoice value").length - 1).toBe(1);
    expect(html.indexOf("Total invoice value")).toBeGreaterThan(html.indexOf(`>Item ${n}<`));
    expect(html.split("Settlement and Payment Record").length - 1).toBe(1);
    const fronts = html.split("Continued on the next page.").length - 1;
    expect(pageCount(html)).toBe(fronts + 2); // continuation fronts + final front + settlement, no blank pages
  });

  it("12 and 15 lines: two fronts and the settlement without a blank page 2, and fills page 1 forward", () => {
    const html12 = render(invoice(12));
    expect(pageCount(html12)).toBe(3);
    const continuedAt = html12.indexOf("Continued on the next page.");
    expect(html12.indexOf(">Item 11<")).toBeLessThan(continuedAt);
    expect(html12.indexOf(">Item 12<")).toBeGreaterThan(continuedAt);

    const html15 = render(invoice(15));
    expect(pageCount(html15)).toBe(3);
    expect(html15).toContain("Continued on the next page.");
    expect(html15.indexOf("Settlement and Payment Record")).toBeGreaterThan(html15.indexOf("Item 15"));
    expect(pageCount(render(invoice(15), settlement, true))).toBe(4);
  });

  it("with no settlement loaded, the back shows nothing received and the full value due", () => {
    const html = render(invoice(1), null);
    expect(html).toContain("Nothing received yet");
    expect(html).toContain("2,06,323.00");
  });
});
