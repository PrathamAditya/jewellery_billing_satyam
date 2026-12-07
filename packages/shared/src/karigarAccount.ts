import { z } from "zod";

/** Karigar account sheet ("hisaab"). Weights are whole milligrams. See packages/calc/src/karigarAccount.ts for the rules. */

export const HISAAB_LISTS = ["given", "received", "box", "goli", "extra"] as const;
export type HisaabList = (typeof HISAAB_LISTS)[number];
export const HISAAB_LIST_MAX = 50;
export const HISAAB_ENTRY_MAX_MG = 1_000_000_000;

const entryWeight = z.number({ error: "Enter the weight in grams" }).int("Weight must be whole milligrams").min(1, "The weight must be more than 0").max(HISAAB_ENTRY_MAX_MG, "Weight is too large");
const label = z.string().trim().max(40, "Name is too long (40 characters at most)").optional().default("");
const plainEntry = z.object({ label, weightMg: entryWeight });
const givenEntry = z.object({ label, weightMg: entryWeight, separate: z.boolean().default(false) });
const list = <T extends z.ZodType>(item: T) => z.array(item).max(HISAAB_LIST_MAX, `At most ${HISAAB_LIST_MAX} entries in one list`).default([]);
const signedMg = z.number({ error: "Enter the previous account in grams" }).int("Weight must be whole milligrams").min(-100_000_000_000).max(100_000_000_000);
const maybeMg = z.number().int();

/** The results the screen showed. The server works them out itself and refuses the save if any differs. */
export const hisaabTotalsSchema = z.object({
  A: maybeMg, B: maybeMg, C: maybeMg, D: maybeMg, E: maybeMg, F: maybeMg, G: maybeMg, H: maybeMg, I: maybeMg,
});

export const hisaabSaveSchema = z
  .object({
    id: z.string().uuid().optional(),
    sheetDate: z.string({ error: "Enter the date" }).regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date as 2026-12-05"),
    pctBps: z.number({ error: "Enter the percentage" }).int().min(0, "The percentage cannot be negative").max(10_000, "The percentage cannot be more than 100%").default(100),
    /** Not null: F is typed by hand instead of being pct% of E. */
    fOverrideMg: z.number().int().min(-HISAAB_ENTRY_MAX_MG).max(HISAAB_ENTRY_MAX_MG).nullable().default(null),
    previousMg: signedMg.default(0),
    notes: z.string().trim().max(500, "Notes are too long (500 characters at most)").optional().nullable().transform((v) => v || null),
    given: list(givenEntry),
    received: list(plainEntry),
    box: list(plainEntry),
    goli: list(plainEntry),
    extra: list(plainEntry),
    totals: hisaabTotalsSchema,
    /** Edit only: the version the screen started from, so two screens cannot overwrite each other. */
    expectedRevision: z.number().int().min(1).optional(),
    /** Edit only: why. */
    reason: z.string().trim().max(300).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.given.length + v.received.length + v.box.length + v.goli.length + v.extra.length === 0) {
      ctx.addIssue({ code: "custom", path: ["given"], message: "Add at least one weight" });
    }
  });
export type HisaabSaveInput = z.input<typeof hisaabSaveSchema>;

export const hisaabVoidSchema = z.object({ reason: z.string({ error: "Say why" }).trim().min(3, "Say why (at least 3 characters)").max(300, "The reason is too long") });

export type HisaabEntry = { label: string; weightMg: number };
export type HisaabGivenEntry = HisaabEntry & { separate: boolean };
export type HisaabResult = { A: number; B: number; C: number; D: number; S: number; E: number; F: number; X: number; G: number; H: number; I: number };

export type HisaabDetail = {
  id: string;
  karigarId: string;
  karigarName: string;
  sheetDate: string;
  revisionNo: number;
  pctBps: number;
  fOverrideMg: number | null;
  previousMg: number;
  notes: string | null;
  result: HisaabResult;
  given: HisaabGivenEntry[];
  received: HisaabEntry[];
  box: HisaabEntry[];
  goli: HisaabEntry[];
  extra: HisaabEntry[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  voidedAt: string | null;
  voidReason: string | null;
  /** True when opened with ?revision=N and N is not the current version. */
  isEarlierVersion: boolean;
};

export type HisaabListItem = { id: string; sheetDate: string; revisionNo: number; result: Pick<HisaabResult, "A" | "B" | "C" | "D" | "G" | "H" | "I">; voidedAt: string | null; createdAt: string };

export type HisaabListResponse = {
  karigar: { id: string; name: string };
  items: HisaabListItem[];
  /** The I of the latest sheet that is not void (0 when there is none): the default for the next sheet's H. */
  previousMg: number;
};

/** Whole-gram text with a sign, for H and I: 3200 -> "+3.200", -1500 -> "-1.500". */
export function signedGrams(mg: number): string {
  const sign = mg < 0 ? "-" : mg > 0 ? "+" : "";
  const abs = Math.abs(mg);
  return `${sign}${Math.floor(abs / 1000)}.${String(abs % 1000).padStart(3, "0")}`;
}
