import { cleanMobile, formatMoney, type InvoiceResponse } from "@jewellery/shared";

/**
 * WhatsApp links (feedback 5 Dec 2026): a message can be started to any number typed on a screen, without the number
 * being saved on a customer. Nothing is sent by the software: WhatsApp opens with the text ready and the person at the
 * counter presses send.
 */

/** The 10-digit number from whatever was typed (spaces, +91, 0 in front), or null when it is not a mobile number. */
export const waNumber = (typed: string | null | undefined): string | null => (typed ? cleanMobile(typed) : null);

/** `https://wa.me/91XXXXXXXXXX?text=...`, or null without a valid number. */
export function waLink(typed: string | null | undefined, text = ""): string | null {
  const n = waNumber(typed);
  if (!n) return null;
  return `https://wa.me/91${n}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

const niceDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** A bill's main figures. Null for a void bill or one whose rate is not fixed yet (it has no amount). */
export function billMessage(inv: Pick<InvoiceResponse, "customerName" | "invoiceNo" | "invoiceDate" | "payablePaise" | "receivedPaise" | "balanceDuePaise" | "voidedAt" | "rateStatus">, shopName: string): string | null {
  if (inv.voidedAt || inv.rateStatus === "pending") return null;
  const lines = [`Namaste ${inv.customerName},`, `Your bill ${inv.invoiceNo} dated ${niceDate(inv.invoiceDate)}${shopName ? ` from ${shopName}` : ""}:`, `Total: ${formatMoney(inv.payablePaise)}`];
  if (inv.receivedPaise > 0) lines.push(`Received: ${formatMoney(inv.receivedPaise)}`);
  lines.push(inv.balanceDuePaise > 0 ? `Balance due: ${formatMoney(inv.balanceDuePaise)}` : "Fully paid. Thank you.");
  return lines.join("\n");
}

export function receiptMessage(args: { customerName: string; receiptNo: string; amountPaise: number; remainingPaise?: number; shopName: string }): string {
  const lines = [`Namaste ${args.customerName},`, `We received ${formatMoney(args.amountPaise)}${args.shopName ? ` at ${args.shopName}` : ""}. Receipt ${args.receiptNo}.`];
  if (args.remainingPaise !== undefined && args.remainingPaise > 0) lines.push(`Advance kept with us: ${formatMoney(args.remainingPaise)}`);
  lines.push("Thank you.");
  return lines.join("\n");
}

export function orderReadyMessage(args: { customerName: string; orderNo: string; shopName: string; expectedDate?: string | null; allReady: boolean; pending?: string[] }): string {
  const lines = [`Namaste ${args.customerName},`];
  if (args.allReady) lines.push(`Your order ${args.orderNo}${args.shopName ? ` at ${args.shopName}` : ""} is ready. You can collect it${args.expectedDate ? ` by ${niceDate(args.expectedDate)}` : ""}.`);
  else {
    lines.push(`Update on your order ${args.orderNo}${args.shopName ? ` at ${args.shopName}` : ""}${args.expectedDate ? ` (delivery ${niceDate(args.expectedDate)})` : ""}.`);
    if (args.pending?.length) lines.push(`Still to be made: ${args.pending.join(", ")}.`);
  }
  lines.push("Thank you.");
  return lines.join("\n");
}
