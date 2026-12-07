import { z } from "zod";
import { isValidBusinessDate } from "./rates";

/** A short payment accepted as a loss (feedback 5 Dec 2026). The amount may not be more than the balance due. */
export const writeOffRequestSchema = z.object({
  id: z.string().uuid().optional(),
  amountPaise: z.number({ error: "Enter the amount" }).int("Amount must be whole paise").min(1, "Amount must be more than 0"),
  reason: z.string().trim().max(200, "Reason is too long (200 characters at most)").optional().nullable().transform((v) => (v ? v : null)),
  date: z.string().refine(isValidBusinessDate, "Date must look like 2026-11-01").optional(),
});
export type WriteOffRequest = z.infer<typeof writeOffRequestSchema>;

export const reverseWriteOffSchema = z.object({ reason: z.string().trim().min(3, "Say why in a few words").max(200, "Reason is too long (200 characters at most)") });

/** The most that may be written off on one bill: a rounding or bargaining amount, not a real discount. */
export const MAX_WRITE_OFF_PAISE = 5_000_00;

export type WriteOffLine = { id: string; date: string; amountPaise: number; reason: string | null; createdBy: string };
