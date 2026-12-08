import { divRoundHalfUp } from "./round";

/**
 * Karigar account sheet ("hisaab"), Satyam's corrected rules of 5 Dec 2026. Pure: whole milligrams only, no I/O.
 *
 *   A = total given        = sum of ALL given entries (entries ticked "separate" are included)
 *   B = total received     = sum of received entries
 *   C = still with karigar = sum of the box weights
 *   D = goli wastage       = sum of goli entries
 *   S = given entries ticked "separate" (kept apart for this calculation)
 *   E = B - S
 *   F = pct% of E          (pct in basis points, default 100 = 1%, rounded half up to a milligram;
 *                           a negative E gives a negative F), or a hand-typed override
 *   X = extra deductions   (Satyam: "agr aur kuch less krne ho")
 *   G = A - B - C - D - F - X
 *   H = previous account   (signed)
 *   I = G + H              positive: the karigar owes the shop metal; negative: the shop owes the karigar
 */

export const KARIGAR_ACCOUNT_LIMITS = {
  /** One entry: up to 1,000 kg, far above anything real, so sums stay far inside safe integers. */
  ENTRY_MAX_MG: 1_000_000_000,
  /** Entries per list. */
  ENTRIES_MAX: 50,
  /** Previous account, either sign. */
  PREVIOUS_MAX_MG: 100_000_000_000,
  PCT_BPS_MAX: 10_000,
  PCT_BPS_DEFAULT: 100,
} as const;

export type KarigarAccountInput = {
  given: { weightMg: number; separate: boolean }[];
  received: number[];
  box: number[];
  goli: number[];
  extra: number[];
  /** Basis points: 100 is 1%. */
  pctBps: number;
  /** When not null, F is this many milligrams instead of pct% of E. */
  fOverrideMg: number | null;
  previousMg: number;
};

export type KarigarAccountResult = {
  /** All in milligrams. E, F, G, H and I can be negative. */
  A: number;
  B: number;
  C: number;
  D: number;
  S: number;
  E: number;
  F: number;
  X: number;
  G: number;
  H: number;
  I: number;
};

export type KarigarAccountOutcome = { ok: true; result: KarigarAccountResult } | { ok: false; message: string };

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const isWeight = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= KARIGAR_ACCOUNT_LIMITS.ENTRY_MAX_MG;

/** pct% of a signed weight, half up on the size of the figure. */
export function percentOfMg(mg: number, pctBps: number): number {
  const size = Number(divRoundHalfUp(BigInt(Math.abs(mg)) * BigInt(pctBps), 10_000n));
  return mg < 0 ? -size : size;
}

export function calculateKarigarAccount(input: KarigarAccountInput): KarigarAccountOutcome {
  const L = KARIGAR_ACCOUNT_LIMITS;
  const lists: [string, number[]][] = [
    ["given", input.given.map((g) => g.weightMg)],
    ["received", input.received],
    ["box", input.box],
    ["goli", input.goli],
    ["extra", input.extra],
  ];
  for (const [name, list] of lists) {
    if (list.length > L.ENTRIES_MAX) return { ok: false, message: `At most ${L.ENTRIES_MAX} ${name} entries` };
    if (!list.every(isWeight)) return { ok: false, message: `Every ${name} weight must be a whole number of milligrams from 0 to ${L.ENTRY_MAX_MG}` };
  }
  if (!Number.isSafeInteger(input.pctBps) || input.pctBps < 0 || input.pctBps > L.PCT_BPS_MAX) return { ok: false, message: "The percentage must be from 0% to 100%" };
  if (input.fOverrideMg !== null && !Number.isSafeInteger(input.fOverrideMg)) return { ok: false, message: "F must be a whole number of milligrams" };
  if (!Number.isSafeInteger(input.previousMg) || Math.abs(input.previousMg) > L.PREVIOUS_MAX_MG) return { ok: false, message: "The previous account is not a valid weight" };

  const A = sum(input.given.map((g) => g.weightMg));
  const S = sum(input.given.filter((g) => g.separate).map((g) => g.weightMg));
  const B = sum(input.received);
  const C = sum(input.box);
  const D = sum(input.goli);
  const X = sum(input.extra);
  const E = B - S;
  const F = input.fOverrideMg !== null ? input.fOverrideMg : percentOfMg(E, input.pctBps);
  const G = A - B - C - D - F - X;
  const H = input.previousMg;
  return { ok: true, result: { A, B, C, D, S, E, F, X, G, H, I: G + H } };
}
