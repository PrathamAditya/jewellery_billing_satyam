import {
  type OrderItemFigures,
  type OrderItemView,
  type OrderResponse,
} from "@jewellery/shared";
import { billTotal, itemFigures, type PricedItem } from "./figures";

/** Spec 016b: reading an order's items and bills. Kept apart from the routes so the order view and the item routes can both use it. */

export type DbItem = {
  id: string;
  order_id: string;
  line_no: number;
  description: string;
  purity: string;
  hsn: "7113" | "9988";
  gross_weight_mg: number;
  net_weight_mg: number;
  polish_bps: number;
  labour_rate_paise_per_kg: number;
  gold_rate_paise_per_kg: number | null;
  rate_fixed_on: string | null;
  notes: string | null;
  needs_hallmark: number;
  hallmark_done: number;
  extra_work: string | null;
  extra_work_done: number;
  ready: number;
  ready_at: string | null;
  removed_at: string | null;
  billed_invoice_id: string | null;
  billed_json: string | null;
};

export const priced = (i: DbItem): PricedItem => ({
  hsn: i.hsn,
  grossWeightMg: i.gross_weight_mg,
  netWeightMg: i.net_weight_mg,
  polishBps: i.polish_bps,
  labourRatePaisePerKg: i.labour_rate_paise_per_kg,
  goldRatePaisePerKg: i.gold_rate_paise_per_kg,
});

/** Spec 016b R9: a billed item shows the figures it was billed with; any other item is worked out from its saved fields. */
function figuresOf(i: DbItem): OrderItemFigures | null {
  if (i.billed_invoice_id && i.billed_json) return (JSON.parse(i.billed_json) as { figures: OrderItemFigures }).figures;
  return itemFigures(priced(i));
}

export function toItemView(i: DbItem): OrderItemView {
  return {
    id: i.id,
    lineNo: i.line_no,
    description: i.description,
    purity: i.purity,
    hsn: i.hsn,
    grossWeightMg: i.gross_weight_mg,
    netWeightMg: i.net_weight_mg,
    polishBps: i.polish_bps,
    labourRatePaisePerKg: i.labour_rate_paise_per_kg,
    goldRatePaisePerKg: i.gold_rate_paise_per_kg,
    rateFixedOn: i.rate_fixed_on,
    notes: i.notes,
    needsHallmark: i.needs_hallmark === 1,
    hallmarkDone: i.hallmark_done === 1,
    extraWork: i.extra_work,
    extraWorkDone: i.extra_work_done === 1,
    ready: i.ready === 1,
    readyAt: i.ready_at,
    figures: figuresOf(i),
    billed: i.billed_invoice_id !== null,
    billedInvoiceId: i.billed_invoice_id,
  };
}

export async function allItems(db: D1Database, orderId: string): Promise<DbItem[]> {
  return (await db.prepare("SELECT * FROM order_items WHERE order_id = ?1 ORDER BY line_no").bind(orderId).all<DbItem>()).results;
}

/** The part of an order response that comes from its items and bills (spec 016b R1, R7, R8). */
export async function orderItemsSummary(db: D1Database, order: { id: string; status: string }): Promise<Pick<OrderResponse, "items" | "removedItemCount" | "billTotalPaise" | "canMakeBill" | "billBlockedReason" | "invoices">> {
  const rows = await allItems(db, order.id);
  const live = rows.filter((r) => !r.removed_at);
  const invoices = (
    await db.prepare("SELECT id, invoice_no, payable_paise, voided_at FROM invoices WHERE order_id = ?1 ORDER BY created_at, id").bind(order.id).all<{ id: string; invoice_no: string; payable_paise: number; voided_at: string | null }>()
  ).results.map((r) => ({ id: r.id, invoiceNo: r.invoice_no, payablePaise: r.payable_paise, voided: r.voided_at !== null }));
  const toBill = live.filter((r) => !r.billed_invoice_id);
  return {
    items: live.map(toItemView),
    removedItemCount: rows.length - live.length,
    billTotalPaise: billTotal(toBill.map(priced)),
    ...billState(order.status, live, toBill),
    invoices,
  };
}

export function billState(status: string, live: DbItem[], toBill: DbItem[]): { canMakeBill: boolean; billBlockedReason: string | null } {
  const block = (reason: string) => ({ canMakeBill: false, billBlockedReason: reason });
  if (status !== "open") return block("Only an open order can be billed.");
  if (live.length === 0) return block("Add the items of the order first.");
  if (toBill.length === 0) return block("Every item is already billed.");
  const notReady = toBill.filter((r) => r.ready !== 1).length;
  if (notReady > 0) return block(`${notReady} of ${toBill.length} item${toBill.length > 1 ? "s are" : " is"} not marked ready yet.`);
  const noRate = toBill.filter((r) => r.gold_rate_paise_per_kg === null).length;
  if (noRate > 0) return block(`${noRate} item${noRate > 1 ? "s have" : " has"} no fixed rate yet.`);
  return { canMakeBill: true, billBlockedReason: null };
}

