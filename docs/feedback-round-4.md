# Showroom feedback of 5 December 2026: what was built

Branch `satyam-feedback-4` (not deployed). Each point: what it was, what exists now, where it is, how it is tested. Questions with defaults are Q260 to Q263 (billing) and Q250 to Q252 (karigar) in `docs/open-questions.md`.

| # | Request (Satyam) | Now | Where | Tests |
|---|---|---|---|---|
| 1 | Remove a line when a second line is added | Each line has a visible red "Remove line" button (it existed but was easy to miss) | `apps/web/src/invoice/LinesEditor.tsx` | e2e `feedback4` |
| 2 | Reverse calculation must be item-wise | Amount typed is for the chosen line alone; "Whole bill" kept as a choice | `apps/web/src/invoice/ReversePanel.tsx` | e2e `feedback4` |
| 3 | Customer paid 98,000 of 98,010: write the 10 off as loss, balance nil | Write-off table, API, checkbox in the receive dialog, "Write off balance" button, reverse, ledger line, printed on the settlement page | migration 0033, `apps/api/src/settlement/routes.ts`, `payments/ReceiveDialog.tsx`, `settlement/SettlementTab.tsx` | `apps/api/test/writeoffs.test.ts`, print test, e2e |
| 4 | Credit note in the invoice's design | Same header, number and date boxes, customer box, items table, GST summary, amount card, footer | `apps/web/src/print/CreditNotePrint.tsx` | `CreditNotePrint.test.ts`, e2e |
| 5 | Payment refund | Refund button on a payment, list of refunds with Print voucher and Reverse, numbered RFD vouchers (A5) | migration 0034, `apps/api/src/refunds/routes.ts`, `payments/RefundDialog.tsx`, `print/ReceiptPrint.tsx` | `refunds.test.ts`, `RefundVoucher.test.ts`, e2e |
| 6 | Order number automatically when an advance comes | Built on branch `satyam-orders` (see its report) | | |
| 7 | Order items, ready flags, rate lock, one-click final bill | Built on branch `satyam-orders` | | |
| 8 | Direct link to create invoice, payment, old gold receipt, credit note, refund | "+ New" page with the five; credit note and refund ask which bill or payment, then open the dialog | `apps/web/src/quick/` | e2e |
| 9 | Notification one week before delivery | Built on branch `satyam-orders` | | |
| 10 | WhatsApp to a typed number without saving it | Link under the mobile box of the invoice form; on the customer, invoice and payment screens | `apps/web/src/whatsapp/` | `links.test.ts`, e2e |
| 11 | Karigar account sheet (A to I) | "Hisaab" on the karigar page | `docs/specs/023b-karigar-hisaab.md` | see that spec |
| 12 | Average rate calculator | "Average rate" in the menu | `packages/calc/src/averageRate.ts`, `apps/web/src/calculator/AverageRatePage.tsx` | `averageRate.test.ts`, e2e |

Deploy (owner, as always): `npm run db:migrate:remote -w @jewellery/api` (0033, 0034, 0040 and the orders migrations), then `npm run deploy`.
