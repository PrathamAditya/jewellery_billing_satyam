import type { OrderReminder, ReminderReason } from "@jewellery/shared";
import { orderReadyMessage } from "../whatsapp/links";

export const REASON_TEXT: Record<ReminderReason, string> = {
  not_ready: "not ready",
  hallmark_pending: "hallmark pending",
  extra_work_pending: "extra work pending",
};

/** "Ring: not ready, hallmark pending" for one item of a reminder. */
export function itemReasonText(i: OrderReminder["items"][number]): string {
  const reasons = i.reasons.map((r) => (r === "extra_work_pending" && i.extraWork ? `extra work pending (${i.extraWork})` : REASON_TEXT[r]));
  return `${i.description}: ${reasons.join(", ")}`;
}

/** "in 3 days", "today", "2 days overdue". */
export function dueText(daysLeft: number): string {
  if (daysLeft === 0) return "today";
  if (daysLeft === 1) return "tomorrow";
  if (daysLeft > 1) return `in ${daysLeft} days`;
  return `${-daysLeft} day${daysLeft === -1 ? "" : "s"} overdue`;
}

/** The WhatsApp text for a reminder: the order and what is still to be done. */
export function reminderMessage(r: OrderReminder, shopName: string): string {
  return orderReadyMessage({ customerName: r.customerName, orderNo: r.orderNo, shopName, expectedDate: r.expectedDate, allReady: false, pending: r.items.map((i) => itemReasonText(i)) });
}
