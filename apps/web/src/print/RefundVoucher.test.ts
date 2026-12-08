import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RefundVoucher } from "@jewellery/shared";
import { RefundVoucherSheet } from "./ReceiptPrint";
import type { Header } from "./common";

/** The refund voucher (feedback 5 Dec 2026): the payment receipt's design, stored figures. */
const header = {
  business: { legalName: "Test Showroom", tagline: "FINE GOLD", addressLines: [], city: "Nadaun", state: "Himachal Pradesh", stateCode: "02", pincode: "", gstin: "", pan: "", phones: [], email: "" },
  bank: { accountName: "", bankName: "", accountNo: "", ifsc: "", upiId: "" },
  texts: { invoiceTerms: [], declaration: "", invoiceNote: "", settlementNote: "", receiptFooter: "", oldGoldSlogan: "", copyLabels: ["SHOP COPY", "CUSTOMER COPY"] },
  limits: { cashWarningPaise: 20_000_000 },
  numbering: { prefixes: { INV: "INV", PAY: "PAY", OGP: "OGP", ORD: "ORD", CN: "CN" }, fyInNumber: false, padDigits: 4 },
  print: { showBisLogo: false, showMetalLine: true },
  logo: null,
} as unknown as Header;

const voucher = (over: Partial<RefundVoucher> = {}) =>
  ({ id: "r1", refundNo: "RFD-0003", date: "2026-12-05", amountPaise: 2_500_00, mode: "upi", reference: "UPI123", remarks: "Order cancelled", reversed: false, reverseReason: null, paymentId: "p1", receiptNo: "PAY-0012", receiptDate: "2026-11-20", orderNo: "ORD-0004", customer: { name: "Asha Verma", mobile: "9876543210", address: "Main Bazaar", pan: null }, ...over }) as RefundVoucher;
const html = (v: RefundVoucher) => renderToStaticMarkup(createElement(RefundVoucherSheet, { v, header, copyLabel: "SHOP COPY" }));

describe("refund voucher print", () => {
  it("uses the receipt design and prints the stored figures", () => {
    const out = html(voucher());
    for (const cls of ["receipt-a5", "p-header", "p-meta-box", "p-customer", "p-receipt-table", "p-pay-amount-card", "receipt-foot"]) expect(out, cls).toContain(cls);
    for (const t of ["Refund Voucher", "RFD-0003", "05 December 2026", "Asha Verma", "UPI", "Txn: UPI123", "PAY-0012", "ORD-0004", "2,500.00", "Rupees Two Thousand Five Hundred Only.", "Order cancelled", "SHOP COPY"]) expect(out, t).toContain(t);
  });
  it("an old refund without a number prints a dash, and a reversed one is stamped", () => {
    expect(html(voucher({ refundNo: null }))).toContain(">-<");
    expect(html(voucher())).not.toContain("REVERSED");
    expect(html(voucher({ reversed: true }))).toContain("REVERSED");
  });
});
