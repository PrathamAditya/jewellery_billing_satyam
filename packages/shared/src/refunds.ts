/** A refund as listed on a payment, and as printed on its voucher (migration 0034 gives it a number). */
export type RefundView = {
  id: string;
  /** Null for refunds made before refunds were numbered. */
  refundNo: string | null;
  date: string;
  amountPaise: number;
  mode: "cash" | "upi" | "bank_transfer" | "cheque";
  reference: string | null;
  remarks: string | null;
  reversed: boolean;
  reverseReason: string | null;
};

export type RefundVoucher = RefundView & {
  paymentId: string;
  receiptNo: string | null;
  receiptDate: string;
  orderNo: string | null;
  customer: { name: string; mobile: string | null; address: string | null; pan: string | null };
};
