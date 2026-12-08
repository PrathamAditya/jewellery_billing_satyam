import { useEffect, useState } from "react";
import type { OrderRemindersResponse } from "@jewellery/shared";
import { getReminders } from "./api";

/** The delivery reminders (spec 016b R10). `enabled` is false for people who cannot see orders. Reloads when `refreshKey` changes. */
export function useReminders(enabled: boolean, refreshKey = ""): OrderRemindersResponse | null {
  const [data, setData] = useState<OrderRemindersResponse | null>(null);
  useEffect(() => {
    if (!enabled) return setData(null);
    let alive = true;
    getReminders().then((r) => alive && setData(r)).catch(() => alive && setData(null));
    return () => {
      alive = false;
    };
  }, [enabled, refreshKey]);
  return data;
}
