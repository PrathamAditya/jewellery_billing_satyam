import { divRoundHalfUp } from "./round";

/**
 * Satyam's average-rate calculator (5 Dec 2026). He bought gold in several lots, each as an amount at a rate, and wants the
 * average rate. Pure, whole numbers only: money in paise, weight in milligrams.
 *
 * Each row: amount paid and the rate it was bought at (paise per 10 g or per g). Its weight is amount / rate, rounded to
 * the weight precision (default 0.01 g, as written on paper). Average rate = total amount / total weight.
 *
 * His example: 20,000 @ 20,000 per 10 g = 10.00 g; 25,000 @ 40,000 = 6.25 g; 18,000 @ 35,000 = 5.14 g; 80,000 @ 1,15,200 = 6.94 g.
 * Total 1,43,000 over 28.33 g = 5,047.65 per g, 50,476.50 per 10 g.
 */
export type AverageRateUnit = "per_10g" | "per_g";

export type AverageRateRow = { amountPaise: number; ratePaise: number };

/** Weight precision in milligrams: 10 means 0.01 g (default, as on paper), 1 means exact to the milligram. */
export type AverageRateOptions = { unit: AverageRateUnit; weightStepMg?: number };

export type AverageRateResult = {
  rows: { amountPaise: number; ratePaise: number; weightMg: number }[];
  totalAmountPaise: number;
  totalWeightMg: number;
  /** Average rate per gram in paise, rounded to the paisa. */
  ratePerGramPaise: number;
  /** Average rate per 10 g: the per-gram figure times 10, as he works it. */
  ratePer10gPaise: number;
};

export type AverageRateOutcome = { ok: true; result: AverageRateResult } | { ok: false; message: string };

const MAX_PAISE = 100_00_00_000 * 100; // 100 crore rupees
const MG_PER_UNIT = { per_10g: 10_000n, per_g: 1_000n } as const;

export function calculateAverageRate(rows: AverageRateRow[], options: AverageRateOptions): AverageRateOutcome {
  if (rows.length === 0) return { ok: false, message: "Add at least one row" };
  if (rows.length > 100) return { ok: false, message: "At most 100 rows" };
  const step = BigInt(options.weightStepMg ?? 10);
  if (step < 1n || step > 1000n) return { ok: false, message: "Weight precision is not valid" };
  const out: AverageRateResult["rows"] = [];
  let totalAmount = 0;
  let totalWeight = 0;
  for (const [i, r] of rows.entries()) {
    const at = `Row ${i + 1}`;
    if (!Number.isSafeInteger(r.amountPaise) || r.amountPaise <= 0) return { ok: false, message: `${at}: enter the amount` };
    if (!Number.isSafeInteger(r.ratePaise) || r.ratePaise <= 0) return { ok: false, message: `${at}: enter the rate` };
    if (r.amountPaise > MAX_PAISE || r.ratePaise > MAX_PAISE) return { ok: false, message: `${at}: the figure is too large` };
    // weight (mg) = amount x mg-per-unit / rate, then rounded to the weight step.
    const exactSteps = divRoundHalfUp(BigInt(r.amountPaise) * MG_PER_UNIT[options.unit], BigInt(r.ratePaise) * step);
    const weightMg = Number(exactSteps * step);
    if (weightMg <= 0) return { ok: false, message: `${at}: the weight is too small to count` };
    out.push({ amountPaise: r.amountPaise, ratePaise: r.ratePaise, weightMg });
    totalAmount += r.amountPaise;
    totalWeight += weightMg;
  }
  const perGram = Number(divRoundHalfUp(BigInt(totalAmount) * 1000n, BigInt(totalWeight)));
  return { ok: true, result: { rows: out, totalAmountPaise: totalAmount, totalWeightMg: totalWeight, ratePerGramPaise: perGram, ratePer10gPaise: perGram * 10 } };
}
