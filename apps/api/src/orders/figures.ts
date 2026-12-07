import { calculateInvoice, polishWeightMg, type InvoiceLineInput } from "@jewellery/calc";
import type { OrderItemFigures } from "@jewellery/shared";

/** The saved fields of an order item that decide its amount (spec 016b R3). */
export type PricedItem = {
  hsn: string;
  grossWeightMg: number;
  netWeightMg: number;
  polishBps: number;
  labourRatePaisePerKg: number;
  goldRatePaisePerKg: number | null;
};

/** The item as an invoice line: the same fields the final bill sends to the invoice API. Gross 0 means "same as net". */
export function itemLineInput(i: PricedItem & { goldRatePaisePerKg: number }): InvoiceLineInput {
  return {
    hsn: i.hsn,
    grossWeightMg: i.grossWeightMg === 0 ? i.netWeightMg : i.grossWeightMg,
    netWeightMg: i.netWeightMg,
    polishMg: polishWeightMg(i.netWeightMg, i.polishBps),
    goldRatePaisePerKg: i.goldRatePaisePerKg,
    labourRatePaisePerKg: i.labourRatePaisePerKg,
    gstRateBps: i.hsn === "9988" ? 500 : 300,
  };
}

/**
 * What a bill of this one item would be: gold plus labour, GST, rounded to the rupee. Null while the rate is not fixed.
 * Same engine and rounding as the invoice; a bill of several items rounds once for the whole bill, so the item totals can
 * differ from the bill total by a few rupees (the order page shows the exact bill total separately).
 */
export function itemFigures(i: PricedItem): OrderItemFigures | null {
  if (i.goldRatePaisePerKg === null) return null;
  const out = calculateInvoice({ taxMode: "intra", lines: [itemLineInput({ ...i, goldRatePaisePerKg: i.goldRatePaisePerKg })] });
  if (!out.ok) return null;
  const r = out.result;
  return { amountPaise: r.taxablePaise, gstPaise: r.taxPaise, payablePaise: r.payablePaise, chargeableWeightMg: r.lines[0]!.chargeableWeightMg };
}

/** The exact bill total of all items together, or null unless every item has a fixed rate. */
export function billTotal(items: PricedItem[]): number | null {
  if (items.length === 0 || items.some((i) => i.goldRatePaisePerKg === null)) return null;
  const out = calculateInvoice({ taxMode: "intra", lines: items.map((i) => itemLineInput({ ...i, goldRatePaisePerKg: i.goldRatePaisePerKg! })) });
  return out.ok ? out.result.payablePaise : null;
}
