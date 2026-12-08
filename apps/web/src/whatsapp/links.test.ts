import { describe, expect, it } from "vitest";
import { billMessage, orderReadyMessage, receiptMessage, waLink, waNumber } from "./links";

describe("WhatsApp links", () => {
  it("accepts a number as typed: spaces, +91, a leading 0", () => {
    expect(waNumber("98765 43210")).toBe("9876543210");
    expect(waNumber("+91 98765-43210")).toBe("9876543210");
    expect(waNumber("098765 43210")).toBe("9876543210");
    expect(waNumber("12345")).toBeNull();
    expect(waNumber("")).toBeNull();
    expect(waNumber(null)).toBeNull();
  });
  it("builds the link with the message encoded, or nothing without a valid number", () => {
    expect(waLink("9876543210")).toBe("https://wa.me/919876543210");
    expect(waLink("9876543210", "Hello & bye")).toBe("https://wa.me/919876543210?text=Hello%20%26%20bye");
    expect(waLink("abc", "x")).toBeNull();
  });
  it("writes the bill, receipt and order messages with the real figures", () => {
    const bill = billMessage({ customerName: "Asha", invoiceNo: "INV-0007", invoiceDate: "2026-12-05", payablePaise: 98_010_00, receivedPaise: 50_000_00, balanceDuePaise: 48_010_00, voidedAt: null, rateStatus: "fixed" }, "Shop");
    expect(bill).toContain("INV-0007");
    expect(bill).toContain("5 Dec 2026");
    expect(bill).toContain("98,010.00");
    expect(bill).toContain("Balance due: ₹48,010.00");
    expect(billMessage({ customerName: "A", invoiceNo: "I", invoiceDate: "2026-12-05", payablePaise: 1, receivedPaise: 0, balanceDuePaise: 1, voidedAt: "x", rateStatus: "fixed" }, "")).toBeNull();
    expect(receiptMessage({ customerName: "Asha", receiptNo: "PAY-0003", amountPaise: 10_000_00, remainingPaise: 4_000_00, shopName: "Shop" })).toContain("Advance kept with us: ₹4,000.00");
    const o = orderReadyMessage({ customerName: "Asha", orderNo: "ORD-0002", shopName: "", allReady: false, expectedDate: "2026-12-20", pending: ["Ring", "Chain"] });
    expect(o).toContain("Still to be made: Ring, Chain.");
    expect(o).toContain("20 Dec 2026");
    expect(orderReadyMessage({ customerName: "A", orderNo: "O", shopName: "", allReady: true })).toContain("is ready");
  });
});
