import { calculateKarigarAccount, type KarigarAccountOutcome } from "@jewellery/calc";
import { parsePercentToBps, parseWeightGrams, type HisaabDetail, type HisaabListResponse } from "@jewellery/shared";
import { api } from "../api";

/** Karigar account sheet (hisaab): calls and the pure helpers the screens share. Weights are typed in grams, kept as mg. */

export const listHisaab = (karigarId: string) => api<HisaabListResponse>(`/api/karigar/karigars/${karigarId}/accounts`);
export const getHisaab = (id: string, revision?: number) => api<HisaabDetail>(`/api/karigar/accounts/${id}${revision ? `?revision=${revision}` : ""}`);
export const saveHisaab = (karigarId: string, body: Record<string, unknown>) => api<HisaabDetail>(`/api/karigar/karigars/${karigarId}/accounts`, { method: "POST", body });
export const updateHisaab = (id: string, body: Record<string, unknown>) => api<HisaabDetail>(`/api/karigar/accounts/${id}`, { method: "PUT", body });
export const voidHisaab = (id: string, reason: string) => api<HisaabDetail>(`/api/karigar/accounts/${id}/void`, { method: "POST", body: { reason } });

const GIVEN_LETTERS = "abcdefghijklmnopqrstuvwxyz";

/** The names Satyam writes the entries with: given a, b, c (a separated one becomes B, C), received x, y, z, boxes b1, b2, goli G1, G2. */
export const tagOf = {
  given: (i: number, separate: boolean) => {
    const t = i < GIVEN_LETTERS.length ? GIVEN_LETTERS[i]! : `a${i - GIVEN_LETTERS.length + 1}`;
    return separate ? t.toUpperCase() : t;
  },
  received: (i: number) => (["x", "y", "z"][i] ?? `x${i + 1}`),
  box: (i: number) => `b${i + 1}`,
  goli: (i: number) => `G${i + 1}`,
  extra: (i: number) => `-${i + 1}`,
};

/** Grams typed with an optional + or - in front (for the previous account and a hand-typed F). Blank is not valid here. */
export function parseSignedGrams(text: string): { ok: true; mg: number } | { ok: false; message: string } {
  const t = text.trim();
  const negative = t.startsWith("-");
  const p = parseWeightGrams(negative || t.startsWith("+") ? t.slice(1) : t);
  if (!p.ok) return p;
  return { ok: true, mg: negative ? -p.mg : p.mg };
}

export type HisaabRow = { key: number; label: string; weight: string; separate: boolean };
export type HisaabFormState = {
  given: HisaabRow[];
  received: HisaabRow[];
  box: HisaabRow[];
  goli: HisaabRow[];
  extra: HisaabRow[];
  pct: string;
  fOverride: string;
  previous: string;
};

export type ParsedSheet = {
  errors: Record<string, string>;
  lists: { given: { label: string; weightMg: number; separate: boolean }[]; received: { label: string; weightMg: number }[]; box: { label: string; weightMg: number }[]; goli: { label: string; weightMg: number }[]; extra: { label: string; weightMg: number }[] };
  pctBps: number | null;
  fOverrideMg: number | null;
  previousMg: number | null;
  outcome: KarigarAccountOutcome | null;
};

/** Turns what was typed into the lists and the result. A row with no weight typed is ignored; a wrong weight is an error on that row. */
export function parseSheet(s: HisaabFormState): ParsedSheet {
  const errors: Record<string, string> = {};
  const lists = { given: [], received: [], box: [], goli: [], extra: [] } as ParsedSheet["lists"];
  for (const kind of ["given", "received", "box", "goli", "extra"] as const) {
    s[kind].forEach((r, i) => {
      if (r.weight.trim() === "") return;
      const p = parseWeightGrams(r.weight);
      if (!p.ok) return void (errors[`${kind}.${i}`] = p.message);
      if (p.mg < 1) return void (errors[`${kind}.${i}`] = "The weight must be more than 0");
      const entry = { label: r.label.trim(), weightMg: p.mg };
      if (kind === "given") lists.given.push({ ...entry, separate: r.separate });
      else lists[kind].push(entry);
    });
  }
  const pct = s.pct.trim() === "" ? ({ ok: true, value: 100 } as const) : parsePercentToBps(s.pct);
  if (!pct.ok) errors.pct = pct.message;
  let fOverrideMg: number | null = null;
  if (s.fOverride.trim() !== "") {
    const f = parseSignedGrams(s.fOverride);
    if (!f.ok) errors.fOverride = f.message;
    else fOverrideMg = f.mg;
  }
  let previousMg: number | null = 0;
  if (s.previous.trim() !== "") {
    const p = parseSignedGrams(s.previous);
    if (!p.ok) {
      errors.previous = p.message;
      previousMg = null;
    } else previousMg = p.mg;
  }
  const pctBps = pct.ok ? pct.value : null;
  const outcome =
    Object.keys(errors).length === 0 && pctBps !== null && previousMg !== null
      ? calculateKarigarAccount({
          given: lists.given.map((g) => ({ weightMg: g.weightMg, separate: g.separate })),
          received: lists.received.map((e) => e.weightMg),
          box: lists.box.map((e) => e.weightMg),
          goli: lists.goli.map((e) => e.weightMg),
          extra: lists.extra.map((e) => e.weightMg),
          pctBps,
          fOverrideMg,
          previousMg,
        })
      : null;
  return { errors, lists, pctBps, fOverrideMg, previousMg, outcome };
}

/** What I means, in plain words. Positive: the karigar owes the shop metal. Negative: the shop owes the karigar. */
export function accountWords(iMg: number): { text: string; tone: "owes" | "owed" | "clear" } {
  if (iMg > 0) return { text: "Karigar owes the shop", tone: "owes" };
  if (iMg < 0) return { text: "Shop owes the karigar", tone: "owed" };
  return { text: "Account is clear", tone: "clear" };
}

export const blankRow = (key: number, separate = false): HisaabRow => ({ key, label: "", weight: "", separate });
