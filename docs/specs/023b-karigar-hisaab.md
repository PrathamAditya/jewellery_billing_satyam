# 023b: Karigar hisaab (account sheet)

Status: Built 2026-12-07 on branch `satyam-karigar` from Satyam's message of 5 December 2026. Additive: the job flow of spec 023 is unchanged. Owner review pending. Open questions Q250 to Q252 in `docs/open-questions.md` (section AC).
Depends on: 023 (karigars), 004 (permissions karigar.view and karigar.edit), 001 (audit, revisions)

## 1. Goal
A sheet per karigar and date that works out, from the metal given, received, left in the karigar's boxes and lost as goli, what the karigar owes the shop (or the shop owes him), carrying the previous account forward.

## 2. Rules
All weights are whole milligrams, typed in grams with up to 3 decimals. The calculation is `packages/calc/src/karigarAccount.ts` (pure).
- H1. **Entries.** Given entries (a, b, c, d ...), each with a "keep apart" tick (the entry becomes a capital letter); received entries (x, y, z ...); box weights (b1, b2 ...); goli wastage entries (G1, G2 ...); other deductions (named). Up to 50 entries in a list; each more than 0.
- H2. **A** = sum of all given entries, the kept-apart ones included. **B** = sum of received. **C** = sum of boxes. **D** = sum of goli. **S** = sum of the kept-apart given entries.
- H3. **E** = B - S. **F** = pct% of E (default 1%, basis points, rounded half up to a milligram, a negative E gives a negative F), or a weight typed by hand.
- H4. **G** = A - B - C - D - F - (other deductions). **H** = previous account (signed). **I** = G + H.
- H5. A positive I: the karigar owes the shop metal (shown green). A negative I: the shop owes the karigar (red). Zero: clear.
- H6. The default H is the I of the karigar's latest sheet that is not void (0 for the first sheet); it can be changed.
- H7. **Worked example** (Satyam's inputs, his written rules): A 100.000, B 35.000, C 45.000, D 1.000, S 20.000, E 15.000, F 0.150, G 18.850, H 3.200, I 22.050 g. His example shows E 19.000, F 1.900, G 17.100, I 20.300; that is reproduced by typing F = 1.900 by hand (Q250).
- H8. **Saving.** One batch: the sheet, its entries and the audit row. The screen sends the totals it showed; the server works the sheet out itself and refuses the save with 409 `totals_mismatch` if any of A to I differs. Results are stored and read back as saved.
- H9. **Edit** needs the version it started from (409 `stale_revision` otherwise) and a reason; it adds revision N+1 (the entries of every version stay readable, the earlier header goes to `record_revisions`). **Void** needs a reason; the sheet stays, marked void, and no longer counts as the previous account. A voided sheet cannot be edited. Nothing is deleted (triggers).
- H10. Permissions: karigar.view reads, karigar.edit saves, edits and voids (owner and manager). A retry with the same client id and content returns the first save.

## 3. Data
Migration `0040_karigar_accounts.sql`: `karigar_accounts` (header, results a_mg ... i_mg, revision_no, void fields) and `karigar_account_entries` (account_id, revision_no, kind given|received|box|goli|extra, sort_no, label, weight_mg, separate). API: `GET|POST /api/karigar/karigars/:id/accounts`, `GET|PUT /api/karigar/accounts/:id` (`?revision=N`), `POST /api/karigar/accounts/:id/void`.

## 4. Screens
Karigar page gets two tabs: Jobs and balance, Hisaab. Hisaab list (account now, one row per sheet). New and change form: date, previous account, percent, the five entry lists each with Add and a visible Remove on every entry, the live A to I table with the formula, the highlighted I box, optional "type F by hand", notes, a reason when changing. Sheet page with Print, Change, Void and earlier versions. Print: A4 portrait at `#/print/karigar-hisaab/:id`. Phones are read-only.

## 5. Tests
`packages/calc/src/karigarAccount.test.ts`, `apps/api/test/karigarAccounts.test.ts`, `apps/web/src/karigar/hisaab.test.ts`, `e2e/karigarHisaab.mjs`.
