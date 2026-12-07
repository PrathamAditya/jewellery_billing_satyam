import { z } from "zod";
import { isValidBusinessDate } from "./rates";
import { PURITIES } from "./invoice";

/** Spec 016 R1: an order collects advances. Status is open, closed or cancelled. */
export const ORDER_STATUSES = ["open", "closed", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const REFUND_MODES = ["cash", "upi", "bank_transfer", "cheque"] as const;
export type RefundMode = (typeof REFUND_MODES)[number];

const optionalText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

export const createOrderSchema = z.object({
  id: z.string().uuid().optional(),
  customerId: z.string().uuid({ error: "Choose the customer" }),
  description: optionalText(300),
  expectedDate: z.string().refine(isValidBusinessDate, "Expected date must look like 2026-12-01").optional().nullable().transform((v) => v ?? null),
  remarks: optionalText(500),
});
export type CreateOrderRequest = z.infer<typeof createOrderSchema>;

export const cancelOrderSchema = z
  .object({
    resolution: z.enum(["transfer", "refund"], { error: "Choose transfer or refund" }),
    refundAmountPaise: z.number().int().min(1).optional(),
    refundMode: z.enum(REFUND_MODES).optional(),
    refundReference: optionalText(60),
    refundDate: z.string().refine(isValidBusinessDate, "Refund date must look like 2026-11-01").optional(),
    remarks: optionalText(300),
  })
  .refine((v) => v.resolution === "transfer" || v.refundMode !== undefined, { message: "Choose how the refund is paid", path: ["refundMode"] });
export type CancelOrderRequest = z.infer<typeof cancelOrderSchema>;

export const refundRequestSchema = z.object({
  id: z.string().uuid().optional(),
  amountPaise: z.number({ error: "Enter the refund amount" }).int().min(1, "Refund must be more than 0"),
  mode: z.enum(REFUND_MODES, { error: "Choose how the money is paid back" }),
  reference: optionalText(60),
  date: z.string().refine(isValidBusinessDate, "Date must look like 2026-11-01"),
  remarks: optionalText(300),
});
export type RefundRequest = z.infer<typeof refundRequestSchema>;

export const reverseRefundSchema = z.object({ reason: z.string().trim().min(1, "Please give a reason").max(300) });

export type OrderResponse = {
  id: string;
  orderNo: string;
  customerId: string;
  customerName: string;
  /** The customer's saved mobile, for the WhatsApp action. */
  customerMobile: string | null;
  description: string;
  expectedDate: string | null;
  status: OrderStatus;
  remarks: string | null;
  cancelResolution: string | null;
  createdAt: string;
  createdBy: string;
  /** Money still held for this order (remaining of its advances). */
  remainingPaise: number;
  advances: { id: string; receiptNo: string | null; receiptDate: string; amountPaise: number; remainingPaise: number; kind: string }[];
  refunds: { id: string; paymentId: string; receiptNo: string | null; amountPaise: number; mode: RefundMode; refundDate: string; reversed: boolean }[];
  history: { at: string; by: string; action: string }[];
  /** Spec 016b: the live (not removed) items, in the order they were added. */
  items: OrderItemView[];
  removedItemCount: number;
  /** The final bill as one invoice of all items, or null until every item has a fixed rate. */
  billTotalPaise: number | null;
  /** Spec 016b R7: whether "Make final bill" can be pressed, and if not, why. */
  canMakeBill: boolean;
  billBlockedReason: string | null;
  /** Bills made from this order (spec 016b R8). */
  invoices: { id: string; invoiceNo: string; payablePaise: number; voided: boolean }[];
};

export type OrderSummary = { id: string; orderNo: string; customerName: string; description: string; status: OrderStatus; remainingPaise: number; createdAt: string };
export type OrderListResponse = { items: OrderSummary[]; nextCursor: string | null };

export type CustomerAdvanceRow = {
  paymentId: string;
  /** The payment mode of this row. A receipt paid in several modes is several rows with the same receipt number. */
  mode?: string;
  receiptNo: string | null;
  orderNo: string | null;
  receiptDate: string;
  kind: string;
  amountPaise: number;
  remainingPaise: number;
};

// ---- Spec 016b: order items, final bill, reminders ----

const int = (message: string) => z.number({ error: message }).int(message);

const itemFields = {
  description: z.string({ error: "Describe the item" }).trim().min(1, "Describe the item").max(200, "Description is too long (200 characters at most)"),
  purity: z.enum(PURITIES, { error: "Choose a purity" }),
  hsn: z.enum(["7113", "9988"], { error: "Choose 7113 or 9988" }),
  grossWeightMg: int("Gross weight is not valid").min(0, "Gross weight cannot be negative"),
  netWeightMg: int("Net weight is not valid").min(1, "Net weight must be more than 0").max(100_000_000, "Net weight is above 100 kg"),
  polishBps: int("Polish percentage is not valid").min(0, "Polish cannot be negative").max(10_000, "Polish cannot be more than 100%"),
  labourRatePaisePerKg: int("Labour rate is not valid").min(0, "Labour rate cannot be negative"),
  goldRatePaisePerKg: int("Gold rate is not valid").min(1, "Gold rate must be more than 0").nullable(),
  notes: optionalText(300),
  needsHallmark: z.boolean(),
  extraWork: optionalText(200),
};

export const createOrderItemSchema = z
  .object({
    id: z.string().uuid().optional(),
    description: itemFields.description,
    purity: itemFields.purity,
    hsn: itemFields.hsn.optional().default("7113"),
    /** Blank or 0 means "same as net". */
    grossWeightMg: itemFields.grossWeightMg.optional().default(0),
    netWeightMg: itemFields.netWeightMg,
    polishBps: itemFields.polishBps.optional().default(0),
    labourRatePaisePerKg: itemFields.labourRatePaisePerKg.optional().default(0),
    goldRatePaisePerKg: itemFields.goldRatePaisePerKg.optional().default(null),
    notes: itemFields.notes,
    needsHallmark: itemFields.needsHallmark.optional().default(false),
    extraWork: itemFields.extraWork,
  })
  .refine((v) => v.grossWeightMg === 0 || v.grossWeightMg >= v.netWeightMg, { message: "Gross weight cannot be less than net weight", path: ["grossWeightMg"] });
export type CreateOrderItemRequest = z.infer<typeof createOrderItemSchema>;

/** Only the fields that are sent change. The three flags are the ready and done switches. */
export const updateOrderItemSchema = z
  .object({
    description: itemFields.description,
    purity: itemFields.purity,
    hsn: itemFields.hsn,
    grossWeightMg: itemFields.grossWeightMg,
    netWeightMg: itemFields.netWeightMg,
    polishBps: itemFields.polishBps,
    labourRatePaisePerKg: itemFields.labourRatePaisePerKg,
    goldRatePaisePerKg: itemFields.goldRatePaisePerKg,
    notes: itemFields.notes,
    needsHallmark: itemFields.needsHallmark,
    extraWork: itemFields.extraWork,
    ready: z.boolean(),
    hallmarkDone: z.boolean(),
    extraWorkDone: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type UpdateOrderItemRequest = z.infer<typeof updateOrderItemSchema>;

export const removeOrderItemSchema = z.object({ reason: optionalText(200) });

/** An order's delivery date may be set or changed later (spec 016b R10). */
export const updateOrderSchema = z
  .object({
    description: optionalText(300),
    expectedDate: z.string().refine(isValidBusinessDate, "Expected date must look like 2026-12-01").nullable(),
    remarks: optionalText(500),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type UpdateOrderRequest = z.infer<typeof updateOrderSchema>;

export const lockRatesSchema = z.object({ date: z.string().refine(isValidBusinessDate, "Date must look like 2026-11-01").optional() });

export const finalBillSchema = z.object({ id: z.string().uuid().optional() });

/** What the order page shows for one item. Figures are for the bill as saved (frozen once billed). */
export type OrderItemFigures = {
  /** Value before GST: gold plus labour. */
  amountPaise: number;
  gstPaise: number;
  /** With GST, rounded to the rupee as a bill of this one item would be. */
  payablePaise: number;
  chargeableWeightMg: number;
};

export type OrderItemView = {
  id: string;
  lineNo: number;
  description: string;
  purity: string;
  hsn: "7113" | "9988";
  grossWeightMg: number;
  netWeightMg: number;
  polishBps: number;
  labourRatePaisePerKg: number;
  /** The locked gold rate, or null when the rate is not fixed. */
  goldRatePaisePerKg: number | null;
  rateFixedOn: string | null;
  notes: string | null;
  needsHallmark: boolean;
  hallmarkDone: boolean;
  extraWork: string | null;
  extraWorkDone: boolean;
  ready: boolean;
  readyAt: string | null;
  figures: OrderItemFigures | null;
  billed: boolean;
  billedInvoiceId: string | null;
};

export type ReminderReason = "not_ready" | "hallmark_pending" | "extra_work_pending";

export type OrderReminder = {
  orderId: string;
  orderNo: string;
  customerName: string;
  customerMobile: string | null;
  description: string;
  expectedDate: string;
  /** Days from today to the delivery date: negative when it is overdue. */
  daysLeft: number;
  items: { itemId: string; description: string; reasons: ReminderReason[]; extraWork: string | null }[];
};

export type OrderRemindersResponse = { items: OrderReminder[]; count: number; withinDays: number };

export const REMINDER_DAYS = 7;
