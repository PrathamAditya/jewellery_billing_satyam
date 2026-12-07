import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CreditNoteDetail } from "@jewellery/shared";
import { CreditNoteSheet } from "./CreditNotePrint";
import type { Header } from "./common";

/** The credit note uses the invoice's own print design (feedback 5 Dec 2026): same boxes, same classes, stored figures. */
const header = {
  business: { legalName: "Test Showroom", tagline: "FINE GOLD", addressLines: [], city: "Nadaun", state: "Himachal Pradesh", stateCode: "02", pincode: "", gstin: "", pan: "", phones: [], email: "" },
  bank: { accountName: "", bankName: "", accountNo: "", ifsc: "", upiId: "" },
  texts: { invoiceTerms: [], declaration: "", invoiceNote: "", settlementNote: "", receiptFooter: "", oldGoldSlogan: "", copyLabels: ["SHOP COPY", "CUSTOMER COPY"] },
  limits: { cashWarningPaise: 20_000_000 },
  numbering: { prefixes: { INV: "INV", PAY: "PAY", OGP: "OGP", ORD: "ORD", CN: "CN" }, fyInNumber: false, padDigits: 4 },
  print: { showBisLogo: false, showMetalLine: true },
  logo: null,
} as unknown as Header;

const note = (over: Partial<CreditNoteDetail> = {}) =>
  ({
    id: "n1", cnNo: "CN-0001", cnDate: "2026-12-05", invoiceId: "i1", invoiceNo: "INV-0007", amountPaise: 10_300_00, voidedAt: null,
    reason: "Ring returned", taxMode: "intra", taxablePaise: 10_000_00, taxPaise: 300_00, totalBeforeRoundOffPaise: 10_300_00, roundOffPaise: 0,
    customer: { name: "Asha Verma", mobile: "9876543210", address: "Main Bazaar", pan: null },
    lines: [{ lineNo: 1, description: "Gold Ring", hsn: "7113", gstRateBps: 300, taxablePaise: 10_000_00 }],
    applications: [], payouts: [], header: null, ...over,
  }) as unknown as CreditNoteDetail;

const html = (n: CreditNoteDetail) => renderToStaticMarkup(createElement(CreditNoteSheet, { note: n, header }));

describe("credit note print", () => {
  it("looks like the invoice: same header, boxes, items table, GST summary and amount card", () => {
    const out = html(note());
    for (const cls of ["p-header", "p-invoice-title", "p-meta-box", "p-customer", "p-items", "p-invoice-summary", "p-totals", "p-grand-total-card", "p-footer"]) expect(out, cls).toContain(cls);
  });
  it("prints the stored figures: number, date, invoice, GST split, total and words", () => {
    const out = html(note());
    for (const t of ["Credit Note", "CN-0001", "05 December 2026", "INV-0007", "Asha Verma", "Gold Ring", "10,000.00", "CGST", "SGST", "150.00", "10,300.00", "Ring returned", "Rupees Ten Thousand Three Hundred Only."]) expect(out, t).toContain(t);
  });
  it("shows IGST for another state, a round-off line, and a VOID stamp only when voided", () => {
    const inter = html(note({ taxMode: "inter", roundOffPaise: 30 }));
    expect(inter).toContain("IGST");
    expect(inter).not.toContain("CGST");
    expect(inter).toContain("+ ₹ 0.30");
    expect(html(note())).not.toContain(">VOID<");
    expect(html(note({ voidedAt: "2026-12-06T10:00:00Z" }))).toContain(">VOID<");
  });
});
