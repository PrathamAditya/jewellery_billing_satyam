import { niceDate } from "../rates/api";
import { getSettings } from "../settings/api";
import WhatsAppBox from "../whatsapp/WhatsAppBox";
import { useEffect, useState } from "react";
import { useReminders } from "./useReminders";
import { dueText, itemReasonText, reminderMessage } from "./remindersText";

/**
 * Spec 016b R10: orders due within a week (or overdue) that still have something to do. Shows nothing when there are none.
 * Each row links to the order and has a WhatsApp action for the customer (the saved mobile, or any number typed there).
 */
export default function RemindersPanel({ title = "Deliveries due soon", refreshKey = "" }: { title?: string; refreshKey?: string }) {
  const data = useReminders(true, refreshKey);
  const [shopName, setShopName] = useState("");
  useEffect(() => {
    // Staff may not read the settings; the message then simply has no shop name.
    getSettings().then((s) => setShopName(s.business.legalName)).catch(() => undefined);
  }, []);
  if (!data || data.items.length === 0) return null;
  return (
    <section className="w-full bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col gap-3" aria-label="Delivery reminders">
      <h2 className="font-semibold text-amber-950">
        {title} ({data.count})
      </h2>
      <p className="text-xs text-amber-900">Orders to be delivered within {data.withinDays} days with an item not ready, a hallmark pending or extra work to do.</p>
      <ul className="flex flex-col gap-3">
        {data.items.map((r) => (
          <li key={r.orderId} className="bg-white border border-amber-200 rounded-lg px-3 py-2 flex flex-col gap-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span>
                <a className="font-medium underline" href={`#/orders/${r.orderId}`}>
                  {r.orderNo}
                </a>{" "}
                <span className="text-sm text-stone-600">{r.customerName}</span>
              </span>
              <span className={`text-sm ${r.daysLeft < 0 ? "text-red-700 font-medium" : "text-stone-700"}`}>
                Delivery {niceDate(r.expectedDate)} ({dueText(r.daysLeft)})
              </span>
            </div>
            <ul className="text-sm text-stone-700 list-disc pl-5">
              {r.items.map((i) => (
                <li key={i.itemId}>{itemReasonText(i)}</li>
              ))}
            </ul>
            <div>
              <WhatsAppBox id={r.orderNo} compact defaultPhone={r.customerMobile} presets={[{ label: "Order update", text: reminderMessage(r, shopName) }]} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
