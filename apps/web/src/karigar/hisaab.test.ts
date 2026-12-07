import { describe, expect, it } from "vitest";
import { accountWords, blankRow, parseSheet, parseSignedGrams, tagOf, type HisaabFormState } from "./hisaab";

const row = (weight: string, separate = false, key = 0) => ({ ...blankRow(key, separate), weight });
const state = (over: Partial<HisaabFormState> = {}): HisaabFormState => ({
  given: [row("10"), row("20", true), row("30"), row("40")],
  received: [row("6"), row("4"), row("5"), row("20")],
  box: [row("16"), row("25"), row("4")],
  goli: [row("0.3"), row("0.2"), row("0.5")],
  extra: [],
  pct: "1",
  fOverride: "",
  previous: "3.2",
  ...over,
});

describe("hisaab screen helpers", () => {
  it("names the entries as Satyam writes them", () => {
    expect([0, 1, 2, 3].map((i) => tagOf.given(i, i === 1))).toEqual(["a", "B", "c", "d"]);
    expect([0, 1, 2, 3].map(tagOf.received)).toEqual(["x", "y", "z", "x4"]);
    expect(tagOf.box(0)).toBe("b1");
    expect(tagOf.goli(2)).toBe("G3");
    expect(tagOf.given(26, false)).toBe("a1");
  });

  it("reads grams with a sign", () => {
    expect(parseSignedGrams("3.200")).toEqual({ ok: true, mg: 3_200 });
    expect(parseSignedGrams("-1.5")).toEqual({ ok: true, mg: -1_500 });
    expect(parseSignedGrams("+0.250")).toEqual({ ok: true, mg: 250 });
    expect(parseSignedGrams("abc").ok).toBe(false);
    expect(parseSignedGrams("1.2345").ok).toBe(false);
  });

  it("works Satyam's example out by his written rules, typed in grams", () => {
    const p = parseSheet(state());
    expect(p.errors).toEqual({});
    expect(p.outcome).toMatchObject({ ok: true, result: { A: 100_000, B: 35_000, C: 45_000, D: 1_000, E: 15_000, F: 150, G: 18_850, H: 3_200, I: 22_050 } });
    expect(parseSheet(state({ fOverride: "1.9" })).outcome).toMatchObject({ ok: true, result: { G: 17_100, I: 20_300 } });
  });

  it("ignores blank rows, and marks a wrong row by its place in its list", () => {
    const p = parseSheet(state({ received: [row("6"), row(""), row("1.2345"), row("0")] }));
    expect(p.lists.received).toHaveLength(1);
    expect(p.errors["received.2"]).toContain("3 decimal");
    expect(p.errors["received.3"]).toContain("more than 0");
    expect(p.outcome).toBeNull();
  });

  it("a blank previous account is 0, a blank percent is 1%, a bad percent is an error", () => {
    const p = parseSheet(state({ previous: "", pct: "" }));
    expect(p.previousMg).toBe(0);
    expect(p.pctBps).toBe(100);
    expect(parseSheet(state({ pct: "abc" })).errors.pct).toBeTruthy();
  });

  it("says in words who owes whom", () => {
    expect(accountWords(500).tone).toBe("owes");
    expect(accountWords(-500).tone).toBe("owed");
    expect(accountWords(0).tone).toBe("clear");
  });
});
