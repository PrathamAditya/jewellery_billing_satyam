import { describe, expect, it } from "vitest";
import { parseItemForm } from "./OrderItems";

const form = (over: Record<string, unknown> = {}) => ({ description: "Gold ring", purity: "22K916" as const, hsn: "7113" as const, gross: "", net: "5.000", polish: "", labour: "", gold: "", notes: "", needsHallmark: false, extraWork: "", ...over });

describe("order item form", () => {
  it("turns the typed boxes into whole milligrams, basis points and paise per kg", () => {
    const p = parseItemForm(form({ gross: "5.400", polish: "2", labour: "800", gold: "12,350", needsHallmark: true, extraWork: " Set stone ", notes: "For Diwali" }));
    expect(p.errors).toEqual({});
    expect(p.body).toEqual({
      description: "Gold ring",
      purity: "22K916",
      hsn: "7113",
      grossWeightMg: 5_400,
      netWeightMg: 5_000,
      polishBps: 200,
      labourRatePaisePerKg: 80_000_000,
      goldRatePaisePerKg: 1_235_000_000,
      notes: "For Diwali",
      needsHallmark: true,
      extraWork: "Set stone",
    });
  });

  it("blank gross means same as net, blank labour is 0, blank gold rate means not fixed", () => {
    const p = parseItemForm(form());
    expect(p.body).toMatchObject({ grossWeightMg: 0, labourRatePaisePerKg: 0, goldRatePaisePerKg: null, polishBps: 0, notes: null, extraWork: null });
  });

  it("says which box is wrong", () => {
    const p = parseItemForm(form({ description: " ", net: "", gross: "4.000", polish: "150", gold: "abc" }));
    expect(p.body).toBeNull();
    expect(Object.keys(p.errors).sort()).toEqual(["description", "gold", "net", "polish"]);
    expect(parseItemForm(form({ gross: "4.000" })).errors.gross).toMatch(/Gross weight cannot be less/);
  });
});
