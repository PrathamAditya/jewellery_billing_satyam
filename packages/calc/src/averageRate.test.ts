import { describe, expect, it } from "vitest";
import { calculateAverageRate } from "./averageRate";

const rupees = (n: number) => n * 100;

describe("average rate calculator", () => {
  it("reproduces Satyam's worked example exactly", () => {
    const out = calculateAverageRate(
      [
        { amountPaise: rupees(20_000), ratePaise: rupees(20_000) },
        { amountPaise: rupees(25_000), ratePaise: rupees(40_000) },
        { amountPaise: rupees(18_000), ratePaise: rupees(35_000) },
        { amountPaise: rupees(80_000), ratePaise: rupees(115_200) },
      ],
      { unit: "per_10g" },
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.rows.map((r) => r.weightMg)).toEqual([10_000, 6_250, 5_140, 6_940]);
    expect(out.result.totalWeightMg).toBe(28_330);
    expect(out.result.totalAmountPaise).toBe(rupees(143_000));
    expect(out.result.ratePerGramPaise).toBe(504_765); // 5,047.65 per gram
    expect(out.result.ratePer10gPaise).toBe(5_047_650); // 50,476.50 per 10 g
  });

  it("can work to the milligram instead of 0.01 g", () => {
    const out = calculateAverageRate([{ amountPaise: rupees(18_000), ratePaise: rupees(35_000) }, { amountPaise: rupees(80_000), ratePaise: rupees(115_200) }], { unit: "per_10g", weightStepMg: 1 });
    expect(out.ok && out.result.rows.map((r) => r.weightMg)).toEqual([5_143, 6_944]);
  });

  it("a rate typed per gram gives the same weights as the same rate per 10 g", () => {
    const a = calculateAverageRate([{ amountPaise: rupees(25_000), ratePaise: rupees(4_000) }], { unit: "per_g" });
    const b = calculateAverageRate([{ amountPaise: rupees(25_000), ratePaise: rupees(40_000) }], { unit: "per_10g" });
    expect(a.ok && b.ok && a.result.totalWeightMg === b.result.totalWeightMg).toBe(true);
  });

  it("a single row whose weight is exact averages to its own rate; one that is not shows the rounding of the paper method", () => {
    const rounded = calculateAverageRate([{ amountPaise: rupees(50_000), ratePaise: rupees(75_000) }], { unit: "per_10g" });
    expect(rounded.ok && rounded.result.rows[0]!.weightMg).toBe(6_670); // 6.6667 g written as 6.67 g
    const out = calculateAverageRate([{ amountPaise: rupees(60_000), ratePaise: rupees(75_000) }], { unit: "per_10g" });
    expect(out.ok && out.result.ratePer10gPaise).toBe(rupees(75_000));
    expect(out.ok && out.result.ratePerGramPaise).toBe(rupees(7_500));
  });

  it("refuses empty input, zero or huge figures, with a message naming the row", () => {
    expect(calculateAverageRate([], { unit: "per_g" })).toEqual({ ok: false, message: "Add at least one row" });
    expect(calculateAverageRate([{ amountPaise: 0, ratePaise: 1 }], { unit: "per_g" })).toEqual({ ok: false, message: "Row 1: enter the amount" });
    expect(calculateAverageRate([{ amountPaise: 1, ratePaise: 0 }], { unit: "per_g" })).toEqual({ ok: false, message: "Row 1: enter the rate" });
    expect(calculateAverageRate([{ amountPaise: 100, ratePaise: 100 }, { amountPaise: Number.MAX_SAFE_INTEGER, ratePaise: 1 }], { unit: "per_g" })).toEqual({ ok: false, message: "Row 2: the figure is too large" });
  });
});
