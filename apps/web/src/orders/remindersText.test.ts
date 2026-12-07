import { describe, expect, it } from "vitest";
import type { OrderReminder } from "@jewellery/shared";
import { dueText, itemReasonText, reminderMessage } from "./remindersText";

const reminder: OrderReminder = {
  orderId: "o1",
  orderNo: "ORD-0004",
  customerName: "Asha",
  customerMobile: "9876543210",
  description: "Bridal set",
  expectedDate: "2026-12-20",
  daysLeft: 3,
  items: [
    { itemId: "a", description: "Ring", reasons: ["not_ready", "hallmark_pending"], extraWork: null },
    { itemId: "b", description: "Chain", reasons: ["extra_work_pending"], extraWork: "Polish twice" },
  ],
};

describe("reminder wording", () => {
  it("says what is pending on each item, including the extra work asked for", () => {
    expect(itemReasonText(reminder.items[0]!)).toBe("Ring: not ready, hallmark pending");
    expect(itemReasonText(reminder.items[1]!)).toBe("Chain: extra work pending (Polish twice)");
  });
  it("says how close the delivery date is", () => {
    expect(dueText(0)).toBe("today");
    expect(dueText(1)).toBe("tomorrow");
    expect(dueText(5)).toBe("in 5 days");
    expect(dueText(-1)).toBe("1 day overdue");
    expect(dueText(-4)).toBe("4 days overdue");
  });
  it("the WhatsApp text names the order, the date and what is still to be done", () => {
    const text = reminderMessage(reminder, "Shop");
    expect(text).toContain("ORD-0004");
    expect(text).toContain("20 Dec 2026");
    expect(text).toContain("Ring: not ready, hallmark pending");
    expect(text).toContain("Chain: extra work pending (Polish twice)");
  });
});
