import { useMemo, useState } from "react";
import { calculateAverageRate, type AverageRateUnit } from "@jewellery/calc";
import { formatMoney, formatWeightGrams, parseRupeesToPaise } from "@jewellery/shared";
import { Alert, btnSecondary, inputClass } from "../customers/ui";

type Row = { amount: string; rate: string };
const blank = (): Row => ({ amount: "", rate: "" });

/**
 * Average rate of several lots of gold (Satyam, 5 Dec 2026). Each row is an amount paid at a rate; the weight of each row is
 * worked out, and the average rate is total amount over total weight. Nothing is saved.
 */
export default function AverageRatePage() {
  const [rows, setRows] = useState<Row[]>([blank(), blank()]);
  const [unit, setUnit] = useState<AverageRateUnit>("per_10g");
  const [exact, setExact] = useState(false);

  const parsed = useMemo(() => {
    const filled = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.amount.trim() || r.rate.trim());
    const errors: Record<number, string> = {};
    const inputs = filled.map(({ r, i }) => {
      const a = parseRupeesToPaise(r.amount, "amount");
      const q = parseRupeesToPaise(r.rate, "rate");
      if (!a.ok) errors[i] = a.message;
      else if (!q.ok) errors[i] = q.message;
      return { amountPaise: a.ok ? a.value : 0, ratePaise: q.ok ? q.value : 0, at: i };
    });
    if (filled.length === 0 || Object.keys(errors).length > 0) return { errors, outcome: null, inputs };
    return { errors, outcome: calculateAverageRate(inputs, { unit, weightStepMg: exact ? 1 : 10 }), inputs };
  }, [rows, unit, exact]);

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const result = parsed.outcome?.ok ? parsed.outcome.result : null;
  const perUnit = unit === "per_10g" ? "per 10 g" : "per g";

  return (
    <div className="flex flex-col gap-5 max-w-3xl">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">Average rate</h1>
          <p className="text-sm text-stone-600">Type each lot as the amount paid and the rate it was bought at. Nothing is saved.</p>
        </div>
        <button
          className={btnSecondary}
          onClick={() => {
            setRows([blank(), blank()]);
            setUnit("per_10g");
            setExact(false);
          }}
        >
          Clear
        </button>
      </div>

      <div className="flex flex-wrap gap-4 items-center text-sm">
        <label className="flex items-center gap-2">
          <span className="font-medium">Rates are</span>
          <select className={`${inputClass} w-36`} value={unit} onChange={(e) => setUnit(e.target.value as AverageRateUnit)} aria-label="Rate unit">
            <option value="per_10g">per 10 g</option>
            <option value="per_g">per gram</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} />
          Exact weights (to the milligram, not rounded to 0.01 g)
        </label>
      </div>

      <div className="flex flex-col gap-2">
        {rows.map((r, i) => {
          const w = result && parsed.inputs.findIndex((x) => x.at === i) >= 0 ? result.rows[parsed.inputs.findIndex((x) => x.at === i)] : null;
          return (
            <div key={i} className="flex flex-wrap items-end gap-3 border border-stone-200 rounded-lg p-3 bg-white">
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-stone-200 text-stone-800 text-xs font-semibold mb-2">{i + 1}</span>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Amount (₹)</span>
                <input className={`${inputClass} w-40`} value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} inputMode="decimal" placeholder="20,000" aria-label={`Amount row ${i + 1}`} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Rate (₹ {perUnit})</span>
                <input className={`${inputClass} w-40`} value={r.rate} onChange={(e) => set(i, { rate: e.target.value })} inputMode="decimal" placeholder="20,000" aria-label={`Rate row ${i + 1}`} />
              </label>
              <div className="flex-1 min-w-[8rem] text-sm pb-2">
                {w ? (
                  <span>
                    Weight <strong>{formatWeightGrams(w.weightMg)} g</strong>
                  </span>
                ) : parsed.errors[i] ? (
                  <span role="alert" className="text-red-700">
                    {parsed.errors[i]}
                  </span>
                ) : null}
              </div>
              <button className="px-3 py-2 text-sm border border-stone-300 rounded-lg text-stone-700 hover:text-red-700 disabled:opacity-40" disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label={`Remove row ${i + 1}`}>
                Remove
              </button>
            </div>
          );
        })}
        <div>
          <button className={btnSecondary} disabled={rows.length >= 100} onClick={() => setRows((rs) => [...rs, blank()])}>
            Add row
          </button>
        </div>
      </div>

      {parsed.outcome && !parsed.outcome.ok && <Alert>{parsed.outcome.message}</Alert>}
      {result && (
        <section className="border border-stone-300 rounded-xl p-4 bg-stone-50 flex flex-col gap-2" aria-label="Average rate result">
          <div className="flex justify-between text-sm">
            <span>Total amount</span>
            <strong>{formatMoney(result.totalAmountPaise)}</strong>
          </div>
          <div className="flex justify-between text-sm">
            <span>Total weight</span>
            <strong>{formatWeightGrams(result.totalWeightMg)} g</strong>
          </div>
          <div className="flex justify-between text-lg border-t border-stone-300 pt-2">
            <span>Average rate per gram</span>
            <strong>{formatMoney(result.ratePerGramPaise)}</strong>
          </div>
          <div className="flex justify-between text-lg">
            <span>Average rate per 10 g</span>
            <strong>{formatMoney(result.ratePer10gPaise)}</strong>
          </div>
          <p className="text-xs text-stone-600">Average rate = total amount / total weight. Each weight is amount / rate{exact ? "" : ", rounded to 0.01 g as on paper"}.</p>
        </section>
      )}
    </div>
  );
}
