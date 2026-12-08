import { Hono } from "hono";
import type { RefundVoucher, RefundView } from "@jewellery/shared";
import type { AppEnv } from "../env";

/** Refund documents: the list on a payment, and one refund with everything its printed voucher shows. */
export const paymentRefundRoutes = new Hono<AppEnv>();
export const refundVoucherRoutes = new Hono<AppEnv>();

type Row = {
  id: string;
  refund_no: string | null;
  refund_date: string;
  amount_paise: number;
  mode: RefundView["mode"];
  reference: string | null;
  remarks: string | null;
  reversed_at: string | null;
  reverse_reason: string | null;
};

const toView = (r: Row): RefundView => ({
  id: r.id,
  refundNo: r.refund_no,
  date: r.refund_date,
  amountPaise: r.amount_paise,
  mode: r.mode,
  reference: r.reference,
  remarks: r.remarks,
  reversed: r.reversed_at !== null,
  reverseReason: r.reverse_reason,
});

paymentRefundRoutes.get("/:id/refunds", async (c) => {
  const db = c.env.DB;
  const pay = await db.prepare("SELECT id FROM payments WHERE id = ?1").bind(c.req.param("id")).first();
  if (!pay) return c.json({ error: "not_found" }, 404);
  const rows = (
    await db
      .prepare("SELECT id, refund_no, refund_date, amount_paise, mode, reference, remarks, reversed_at, reverse_reason FROM payment_refunds WHERE payment_id = ?1 ORDER BY created_at, id")
      .bind(pay.id)
      .all<Row>()
  ).results;
  return c.json({ items: rows.map(toView) });
});

refundVoucherRoutes.get("/:id", async (c) => {
  const db = c.env.DB;
  const r = await db
    .prepare(
      `SELECT r.id, r.refund_no, r.refund_date, r.amount_paise, r.mode, r.reference, r.remarks, r.reversed_at, r.reverse_reason,
              p.id AS payment_id, p.receipt_no, p.receipt_date, o.order_no,
              cu.name AS c_name, cu.mobile AS c_mobile, cu.address AS c_address, cu.pan AS c_pan
       FROM payment_refunds r
       JOIN payments p ON p.id = r.payment_id
       LEFT JOIN orders o ON o.id = p.order_id
       LEFT JOIN customers cu ON cu.id = p.customer_id
       WHERE r.id = ?1`,
    )
    .bind(c.req.param("id"))
    .first<Row & { payment_id: string; receipt_no: string | null; receipt_date: string; order_no: string | null; c_name: string | null; c_mobile: string | null; c_address: string | null; c_pan: string | null }>();
  if (!r) return c.json({ error: "not_found" }, 404);
  const body: RefundVoucher = {
    ...toView(r),
    paymentId: r.payment_id,
    receiptNo: r.receipt_no,
    receiptDate: r.receipt_date,
    orderNo: r.order_no,
    customer: { name: r.c_name ?? "Customer", mobile: r.c_mobile, address: r.c_address, pan: r.c_pan },
  };
  return c.json(body);
});
