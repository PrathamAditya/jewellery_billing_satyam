import { describe, expect, it } from "vitest";
import { calculateKarigarAccount, percentOfMg, type KarigarAccountInput } from "./karigarAccount";

const g = (weightMg: number, separate = false) => ({ weightMg, separate });
const base = (over: Partial<KarigarAccountInput> = {}): KarigarAccountInput => ({
  given: [g(10_000), g(20_000, true), g(30_000), g(40_000)],
  received: [6_000, 4_000, 5_000, 20_000],
  box: [16_000, 25_000, 4_000],
  goli: [300, 200, 500],
  extra: [],
  pctBps: 100,
  fOverrideMg: null,
  previousMg: 3_200,
  ...over,
});
const ok = (i: KarigarAccountInput) => {
  const r = calculateKarigarAccount(i);
  if (!r.ok) throw new Error(r.message);
  return r.result;
};

describe("karigar account sheet: Satyam's rules (5 Dec 2026)", () => {
  it("his example inputs, by his WRITTEN rules (E = B - separate, F = 1% of E)", () => {
    const r = ok(base());
    expect(r).toMatchObject({ A: 100_000, B: 35_000, C: 45_000, D: 1_000, S: 20_000, E: 15_000, F: 150, X: 0, G: 18_850, H: 3_200, I: 22_050 });
  });

  it("his example as he SHOWED it: F typed as 1.90 g gives G 17.10 g and I 20.30 g", () => {
    const r = ok(base({ fOverrideMg: 1_900 }));
    expect(r.F).toBe(1_900);
    expect(r.G).toBe(17_100);
    expect(r.I).toBe(20_300);
  });

  it.each([
    ["no separated entry: S is 0 and E is B", { given: [g(100_000)] }, { S: 0, E: 35_000, F: 350, G: 100_000 - 35_000 - 45_000 - 1_000 - 350 }],
    ["everything separated: S is A", { given: [g(10_000, true), g(90_000, true)] }, { S: 100_000, E: -65_000, F: -650 }],
    ["1% of 0.050 g rounds half up to 1 mg", { given: [g(1_000)], received: [50], box: [], goli: [], previousMg: 0 }, { E: 50, F: 1 }],
    ["1% of 0.049 g rounds down to 0", { given: [g(1_000)], received: [49], box: [], goli: [], previousMg: 0 }, { E: 49, F: 0 }],
    ["0% means F is 0", { pctBps: 0 }, { F: 0 }],
    ["2.5%", { pctBps: 250 }, { F: 375 }],
  ] as const)("%s", (_name, over, expected) => {
    expect(ok(base(over as Partial<KarigarAccountInput>))).toMatchObject(expected);
  });

  it("extra deductions are taken off G", () => {
    const r = ok(base({ extra: [500, 250] }));
    expect(r.X).toBe(750);
    expect(r.G).toBe(18_850 - 750);
    expect(r.I).toBe(18_850 - 750 + 3_200);
  });

  it("a negative previous account lowers I, and I can be negative (the shop owes the karigar)", () => {
    const r = ok(base({ previousMg: -30_000 }));
    expect(r.H).toBe(-30_000);
    expect(r.I).toBe(18_850 - 30_000);
    expect(r.I).toBeLessThan(0);
  });

  it("a sheet with only gold given and nothing back: G is all of it", () => {
    const r = ok({ given: [g(5_000)], received: [], box: [], goli: [], extra: [], pctBps: 100, fOverrideMg: null, previousMg: 0 });
    expect(r).toMatchObject({ A: 5_000, B: 0, E: 0, F: 0, G: 5_000, I: 5_000 });
  });

  it("is exact in whole milligrams: no float drift on awkward sums", () => {
    const r = ok({ given: Array.from({ length: 10 }, () => g(100)), received: [], box: [], goli: Array.from({ length: 3 }, () => 100), extra: [], pctBps: 100, fOverrideMg: null, previousMg: 0 });
    expect(r.A).toBe(1_000);
    expect(r.G).toBe(700);
  });

  it("percentOfMg is symmetric around zero", () => {
    expect(percentOfMg(15_000, 100)).toBe(150);
    expect(percentOfMg(-15_000, 100)).toBe(-150);
    expect(percentOfMg(0, 100)).toBe(0);
    expect(percentOfMg(50, 100)).toBe(1);
    expect(percentOfMg(-50, 100)).toBe(-1);
  });

  it("refuses bad figures with a plain message", () => {
    const bad = (over: Partial<KarigarAccountInput>) => {
      const r = calculateKarigarAccount(base(over));
      expect(r.ok).toBe(false);
      return r.ok ? "" : r.message;
    };
    expect(bad({ received: [-1] })).toContain("received");
    expect(bad({ box: [1.5] })).toContain("box");
    expect(bad({ goli: [2_000_000_000] })).toContain("goli");
    expect(bad({ pctBps: 10_001 })).toContain("percentage");
    expect(bad({ fOverrideMg: 1.5 })).toContain("F must");
    expect(bad({ previousMg: 1e12 })).toContain("previous");
    expect(bad({ extra: Array.from({ length: 51 }, () => 1) })).toContain("At most 50");
  });
});
