import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OldGoldResponse, PaymentResponse } from "@jewellery/shared";
import { OldGoldSheets, PaymentReceipt } from "./ReceiptPrint";
import type { Header } from "./common";

const header = {
  business: {
    legalName: "Baba Jewellers",
    tagline: "FINE GOLD · CRAFTED JEWELLERY",
    addressLines: ["Main Market"],
    city: "Nadaun",
    state: "Himachal Pradesh",
    stateCode: "02",
    pincode: "177033",
    gstin: "",
    pan: "",
    phones: ["9876543210"],
    email: "",
  },
  bank: { accountName: "", bankName: "", accountNo: "", ifsc: "", upiId: "" },
  texts: {
    invoiceTerms: ["Goods once sold are not returned."],
    declaration: "",
    invoiceNote: "GST note.",
    settlementNote: "Settlement note.",
    receiptFooter: "Receipt acknowledges money received; it is not a tax invoice.",
    oldGoldSlogan: "OLD GOLD TODAY, A BRIGHTER TOMORROW",
    copyLabels: ["SHOP COPY", "CUSTOMER COPY"],
  },
  limits: { cashWarningPaise: 20_000_000 },
  numbering: { prefixes: { INV: "INV", PAY: "PAY", OGP: "OGP", ORD: "ORD", CN: "CN" }, fyInNumber: false, padDigits: 4 },
  print: { showBisLogo: false, showMetalLine: true },
  logo: null,
} as unknown as Header;

describe("receipt print: reference structure and figures", () => {
  it("renders payment receipt matching payment-receipt.html structure with order, customer ref, and balance due", () => {
    const payment: PaymentResponse = {
      id: "p1",
      kind: "invoice_payment",
      receiptNo: "PAY-0001",
      receiptDate: "2026-11-01",
      customerId: "c1",
      customerNo: "C0001",
      orderNo: null,
      payer: { name: "Smt. Sunita Sharma", mobile: "9876543210", pan: "ABCDE1234F", address: "Nadaun", aadhaar: "XXXX XXXX 7890" },
      mode: "upi",
      reference: "UPI123",
      amountPaise: 5_000_000,
      remainingPaise: 0,
      remarks: "Payment received against INV-0001",
      voided: false,
      voidReason: null,
      allocations: [{ id: "a1", invoiceId: "i1", invoiceNo: "INV-0001", amountPaise: 5_000_000, reversed: false, reversedAt: null }],
      advanceSummary: null,
      invoiceBalanceDuePaise: 6_840_800,
      cheque: null,
      modeLines: [{ id: "p1", mode: "upi", reference: "UPI123", amountPaise: 5_000_000, remainingPaise: 0, voided: false, cheque: null }],
      header: null,
      createdAt: "2026-11-01T10:00:00Z",
      createdBy: "owner",
    };

    const html = renderToStaticMarkup(createElement(PaymentReceipt, { p: payment, header, copyLabel: "CUSTOMER COPY" }));
    for (const s of [
      "Payment Receipt",
      "Payment Acknowledgement",
      "PAY-0001",
      "C0001",
      "XXXX XXXX 7890",
      "INV-0001",
      "Txn: UPI123",
      "50,000.00",
      "68,408.00",
      "Payment Against Invoice",
      "Rupees Fifty Thousand Only.",
    ]) {
      expect(html, s).toContain(s);
    }
  });

  it("renders old gold purchase receipt matching old-gold-purchase-receipt.html structure", () => {
    const og: OldGoldResponse = {
      id: "og1",
      receiptNo: "OGP-0001",
      receiptDate: "2026-11-01",
      customerId: "c1",
      customerNo: "C0001",
      payer: { name: "SATYAM", mobile: "9876543210", pan: "ABCDE1234F", address: null, aadhaar: "XXXX XXXX 7890" },
      treatment: "advance",
      treatmentLabel: "Transfer to Customer Advance",
      status: "Advance Created",
      settlementMethod: "Ledger Adjustment",
      settlementNote: "Old gold purchased from the customer.",
      invoiceId: null,
      invoiceNo: null,
      invoiceBalanceDuePaise: null,
      orderId: "o1",
      orderNo: "ORD-0001",
      rows: [{ lineNo: 1, description: "Old Gold", grossMg: 25_000, lessMg: 2_020, netMg: 22_980, karat: "22K", purityBps: 7526, rateKgPaise: 1_480_000_000, amountPaise: 25_596_227 }],
      originalPaise: 25_596_227,
      roundOffPaise: -27,
      finalPaise: 25_596_200,
      parts: { directPaise: 0, advancePaise: 25_596_200, invoiceAdjustPaise: 0 },
      payment: { id: "p2", receiptNo: "PAY-0002", remainingPaise: 25_596_200 },
      payouts: [],
      voided: false,
      voidReason: null,
      createdAt: "2026-11-01T10:00:00Z",
      createdBy: "owner",
      header: null,
    };

    const html = renderToStaticMarkup(createElement(OldGoldSheets, { r: og, header, labels: ["SHOP COPY"] }));
    for (const s of [
      "Old Gold Purchase",
      "OGP-0001",
      "Transfer to Customer Advance",
      "C0001",
      "ORD-0001 · PAY-0002",
      "25.00",
      "2.02",
      "22.98",
      "75.26",
      "14,800.00",
      "2,55,962.27",
      "- ₹ 0.27",
      "2,55,962.00",
      "OLD GOLD TODAY, A BRIGHTER TOMORROW",
    ]) {
      expect(html, s).toContain(s);
    }
  });
});
