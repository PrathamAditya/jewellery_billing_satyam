import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  MODE_LABEL,
  amountInWords,
  formatMoney,
  formatRoundOffPrint,
  formatWeightPrint,
  paginateByUnits,
  rowUnits,
  type OldGoldResponse,
  type PaymentMode,
  type PaymentResponse,
  type RefundVoucher,
} from "@jewellery/shared";
import { Brand, ShopDetails, money, type Header } from "./common";
import { niceDate } from "./InvoicePrint";

/** Spec 014 R18: the payment type words printed on the receipt. */
const PAYMENT_TYPE: Record<PaymentResponse["kind"], string> = {
  advance: "Advance Payment",
  invoice_payment: "Payment Against Invoice",
  at_sale: "Payment At Delivery",
  opening_advance: "Opening Advance",
  old_gold: "Old Gold",
};

const REF_PREFIX: Record<PaymentMode, string> = {
  cash: "Ref:",
  upi: "Txn:",
  card: "Ref:",
  cheque: "Cheque No.:",
  bank_transfer: "UTR:",
  old_gold: "Ref:",
};

/** Spec 014 R19: rate per gram from the stored rate per kg (paise). */
const ratePerGram = (rateKgPaise: number) => formatMoney(Math.round(rateKgPaise / 1000));

/** Spec 014 R18: payment receipt on A5 landscape paper, matching payment-receipt.html. */
export function PaymentReceipt({ p, header, copyLabel }: { p: PaymentResponse; header: Header; copyLabel: string }) {
  const invoiceRefs = [...new Set(p.allocations.filter((a) => !a.reversed).map((a) => a.invoiceNo).filter((n): n is string => Boolean(n)))].join(", ");
  const summary = p.advanceSummary;
  const hasBalanceDue = p.invoiceBalanceDuePaise !== null && p.invoiceBalanceDuePaise !== undefined;
  const isAdvanceReceipt = p.kind === "advance" || p.kind === "opening_advance" || p.kind === "old_gold";
  const againstText = invoiceRefs || p.orderNo || "-";

  return (
    <div className="receipt-a5 receipt-a5--payment">
      {p.voided && <div className="void-stamp small">VOID</div>}
      <div className="receipt-col">
        <div className="receipt-main">
          <header className="p-header">
            <div>
              <Brand header={header} />
              <ShopDetails header={header} />
            </div>
            <div className="p-receipt-title">
              <div className="p-copy-label">{copyLabel}</div>
              <h1>Payment Receipt</h1>
              <div className="p-decorative-rule" />
              <p>Payment Acknowledgement</p>
            </div>
          </header>

          <div className="p-meta">
            <div className="p-meta-box">
              <div className="label">Receipt Number</div>
              <div className="value">{p.receiptNo}</div>
            </div>
            <div className="p-meta-box">
              <div className="label">Receipt Date</div>
              <div className="value">{niceDate(p.receiptDate)}</div>
            </div>
          </div>

          <div className="p-customer">
            <div className="p-customer-head">
              <div className="p-card-label">Received From (Customer Details)</div>
              <div className="p-customer-badge">Payment Received</div>
            </div>
            <div className="p-customer-layout">
              <div className="p-customer-primary">
                <div className="p-customer-name">{p.payer.name}</div>
                <div className="p-customer-address">{p.payer.address || "INDIA"}</div>
              </div>
              <div className="p-customer-grid">
                {p.payer.mobile && (
                  <div className="p-c-field">
                    <span className="p-c-label">Contact / Mobile</span>
                    <span className="p-c-val">{p.payer.mobile}</span>
                  </div>
                )}
                {p.payer.pan && (
                  <div className="p-c-field">
                    <span className="p-c-label">PAN Number</span>
                    <span className="p-c-val">{p.payer.pan}</span>
                  </div>
                )}
                {p.customerNo && (
                  <div className="p-c-field">
                    <span className="p-c-label">Customer Ref.</span>
                    <span className="p-c-val">{p.customerNo}</span>
                  </div>
                )}
                {p.payer.aadhaar && (
                  <div className="p-c-field">
                    <span className="p-c-label">Aadhaar / ID Ref</span>
                    <span className="p-c-val">{p.payer.aadhaar}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="p-section-head">
            <h2>Payment Details</h2>
            <span>{isAdvanceReceipt ? "Advance Receipt" : "Receipt Record"}</span>
          </div>

          <table className="p-receipt-table">
            <thead>
              <tr>
                <th style={{ width: "33%" }}>Particular</th>
                <th style={{ width: "24%" }}>Payment Mode</th>
                <th style={{ width: "25%" }}>{isAdvanceReceipt && !invoiceRefs ? "Against Order" : "Against Invoice"}</th>
                <th className="right" style={{ width: "18%" }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {p.modeLines.map((l, i) => (
                <tr key={l.id}>
                  <td>
                    <strong>{p.modeLines.length > 1 ? `Payment received (${i + 1} of ${p.modeLines.length})` : "Payment Received"}</strong>
                  </td>
                  <td>
                    <span>{MODE_LABEL[l.mode]}</span>
                    {l.voided && p.modeLines.length > 1 ? " · VOID" : ""}
                    {l.reference && (
                      <div className="p-ref-sub">
                        {REF_PREFIX[l.mode]} {l.reference}
                      </div>
                    )}
                  </td>
                  <td>{i === 0 ? againstText : ""}</td>
                  <td className="right">{money(l.amountPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="p-pay-amount-card">
            <div>
              <div className="p-pay-amount-label">Total Amount Received</div>
              <div className="p-pay-amount-main">
                <span className="currency">₹</span>
                <span className="figure">{formatMoney(p.amountPaise).replace(/^₹\s*/, "")}</span>
              </div>
            </div>
            {hasBalanceDue && (
              <div className="p-pay-due-box">
                <div className="p-pay-due-label">Balance Due</div>
                <div className="p-pay-due-val">{money(p.invoiceBalanceDuePaise!)}</div>
              </div>
            )}
          </div>

          <div className="p-amount-words">
            <div className="p-words-title">Amount in Words</div>
            <div className="p-words-text">{amountInWords(p.amountPaise)}</div>
          </div>

          <div className="p-info-grid">
            <div className="p-info-box">
              <div className="p-info-title">Payment Type</div>
              <div className="p-info-text">{PAYMENT_TYPE[p.kind]}</div>
            </div>

            {summary && (isAdvanceReceipt || summary.thisRemainingPaise > 0) ? (
              <div className="p-info-box">
                <div className="p-info-title">Advance Summary</div>
                <div className="p-info-text">
                  Previous advance remaining: {money(summary.previousRemainingPaise)}
                  <br />
                  This receipt remaining: {money(summary.thisRemainingPaise)}
                  <br />
                  <strong>Total available: {money(summary.totalAvailablePaise)}</strong>
                </div>
              </div>
            ) : hasBalanceDue ? (
              <div className="p-info-box">
                <div className="p-info-title">Outstanding Summary</div>
                <div className="p-info-text">
                  Amount Received: {money(p.amountPaise)}
                  <br />
                  <strong>Balance Due: {money(p.invoiceBalanceDuePaise!)}</strong>
                </div>
              </div>
            ) : null}
          </div>

          {p.remarks && (
            <div className="p-remarks">
              <div className="p-remarks-title">Remarks</div>
              <div className="p-remarks-text">{p.remarks}</div>
            </div>
          )}
        </div>

        <footer className="receipt-foot">
          <div className="p-footer-disclaimer">{header.texts.receiptFooter}</div>
          <div className="p-signature">
            <div className="p-signature-line">Authorised Signatory</div>
          </div>
        </footer>
      </div>
    </div>
  );
}

/**
 * Spec 014 R19: old gold purchase receipt on A5 landscape paper, matching old-gold-purchase-receipt.html.
 * Feedback point 12 allows up to 50 rows across as many A5 sheets as needed.
 */
type OldGoldRows = OldGoldResponse["rows"];

function OldGoldBlock({
  r,
  header,
  copyLabel,
  rows,
  partNo,
  partCount,
  isLast,
}: {
  r: OldGoldResponse;
  header: Header;
  copyLabel: string;
  rows: OldGoldRows;
  partNo: number;
  partCount: number;
  isLast: boolean;
}) {
  const refParts = [r.invoiceNo, r.orderNo, r.payment?.receiptNo, ...r.payouts.filter((p) => !p.voided).map((p) => p.reference)].filter(Boolean);
  const refText = [...new Set(refParts)].join(" · ") || "-";
  const hasBalanceDue = r.invoiceBalanceDuePaise !== null && r.invoiceBalanceDuePaise !== undefined;
  const activePayout = r.payouts.find((p) => !p.voided);
  const methodText =
    r.settlementMethod === "Direct Payment" && activePayout
      ? `${MODE_LABEL[activePayout.mode as PaymentMode] ?? activePayout.mode}`
      : r.settlementMethod;

  return (
    <div className="receipt-a5 receipt-a5--oldgold">
      {r.voided && <div className="void-stamp small">VOID</div>}
      <div className="receipt-col">
        <div className="receipt-main" data-receipt-main data-receipt-last={isLast ? "1" : "0"}>
          <header className="p-header">
            <div>
              <Brand header={header} />
              <ShopDetails header={header} />
            </div>
            <div className="p-receipt-title">
              <div className="p-copy-label">
                {copyLabel}
                {partCount > 1 ? ` · Sheet ${partNo} of ${partCount}` : ""}
              </div>
              <h1>Old Gold Purchase</h1>
              <div className="p-decorative-rule" />
              <p>Purchase &amp; Settlement Record</p>
            </div>
          </header>

          <div className="p-meta">
            <div className="p-meta-box">
              <div className="label">Purchase Receipt No.</div>
              <div className="value">{r.receiptNo}</div>
            </div>
            <div className="p-meta-box">
              <div className="label">Receipt Date</div>
              <div className="value">{niceDate(r.receiptDate)}</div>
            </div>
            <div className="p-meta-box">
              <div className="label">Settlement Treatment</div>
              <div className="value">{r.treatmentLabel}</div>
            </div>
          </div>

          <div className="p-customer">
            <div className="p-customer-head">
              <div className="p-card-label">Received From (Customer Details)</div>
              <div className="p-customer-badge">Old Gold Seller</div>
            </div>
            <div className="p-customer-layout">
              <div className="p-customer-primary">
                <div className="p-customer-name">{r.payer.name}</div>
                <div className="p-customer-address">{r.payer.address || "INDIA"}</div>
              </div>
              <div className="p-customer-grid">
                {r.payer.mobile && (
                  <div className="p-c-field">
                    <span className="p-c-label">Contact / Mobile</span>
                    <span className="p-c-val">{r.payer.mobile}</span>
                  </div>
                )}
                {r.payer.pan && (
                  <div className="p-c-field">
                    <span className="p-c-label">PAN Number</span>
                    <span className="p-c-val">{r.payer.pan}</span>
                  </div>
                )}
                {r.customerNo && (
                  <div className="p-c-field">
                    <span className="p-c-label">Customer Ref.</span>
                    <span className="p-c-val">{r.customerNo}</span>
                  </div>
                )}
                {r.payer.aadhaar && (
                  <div className="p-c-field">
                    <span className="p-c-label">Aadhaar / ID Ref</span>
                    <span className="p-c-val">{r.payer.aadhaar}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="p-section-head">
            <h2>Old Gold Details</h2>
          </div>

          <table className="p-receipt-table">
            <colgroup>
              <col style={{ width: "4%" }} />
              <col style={{ width: "26%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "9%" }} />
              <col style={{ width: "10%" }} />
              <col style={{ width: "9%" }} />
              <col style={{ width: "12%" }} />
              <col style={{ width: "20%" }} />
            </colgroup>
            <thead>
              <tr>
                <th>S.No.</th>
                <th>Description</th>
                <th>
                  Gross Wt.
                  <br />
                  (gm)
                </th>
                <th>
                  Less
                  <br />
                  (gm)
                </th>
                <th>
                  Net Wt.
                  <br />
                  (gm)
                </th>
                <th>
                  Purity
                  <br />
                  (%)
                </th>
                <th>
                  Rate
                  <br />
                  (₹/gm)
                </th>
                <th>
                  Amount
                  <br />
                  (₹)
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.lineNo}>
                  <td>{x.lineNo}</td>
                  <td className="desc">{x.description}</td>
                  <td>{formatWeightPrint(x.grossMg)}</td>
                  <td>{formatWeightPrint(x.lessMg)}</td>
                  <td>{formatWeightPrint(x.netMg)}</td>
                  <td>{(x.purityBps / 100).toFixed(2)}</td>
                  <td>{ratePerGram(x.rateKgPaise)}</td>
                  <td className="right">{money(x.amountPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {isLast ? (
            <>
              <div className="p-og-settlement-card">
                <div className="p-og-settlement-grid">
                  <div>
                    <div className="p-og-settle-label">Settlement Method</div>
                    <div className="p-og-settle-value">{methodText}</div>
                  </div>
                  <div>
                    <div className="p-og-settle-label">{r.invoiceNo ? "Invoice / Advance Ref." : "Order / Advance Reference"}</div>
                    <div className="p-og-settle-value">{refText}</div>
                  </div>
                  <div>
                    <div className="p-og-settle-label">Payment Status</div>
                    <div className="p-og-settle-value">{r.status}</div>
                  </div>
                </div>
              </div>

              <div className="p-og-amount-card">
                <div className="p-og-amount-title">Amount Summary</div>
                <div className="p-og-breakdown">
                  <div className="p-og-breakdown-item">
                    <span>Original Amount</span>
                    <span>{money(r.originalPaise)}</span>
                  </div>
                  <div className="p-og-breakdown-item">
                    <span>Round Off</span>
                    <span>{formatRoundOffPrint(r.roundOffPaise)}</span>
                  </div>
                  <div className="p-og-breakdown-final">
                    <div className="p-og-final-label">Final Amount</div>
                    <div className="p-og-final-main">
                      <span className="currency">₹</span>
                      <span className="figure">{formatMoney(r.finalPaise).replace(/^₹\s*/, "")}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-amount-words">
                <div className="p-words-title">Amount in Words</div>
                <div className="p-words-text">{amountInWords(r.finalPaise)}</div>
              </div>

              {hasBalanceDue && (
                <div className="p-invoice-balance-card">
                  <div className="p-invoice-balance-title">Invoice balance after Old Gold adjustment</div>
                  <div className="p-invoice-balance-grid">
                    <div className="p-invoice-balance-item">
                      <span>Invoice No.</span>
                      <strong>{r.invoiceNo ?? "-"}</strong>
                    </div>
                    <div className="p-invoice-balance-item">
                      <span>Old Gold Adjustment</span>
                      <strong>− {money(r.parts.invoiceAdjustPaise || r.finalPaise)}</strong>
                    </div>
                    <div className="p-invoice-balance-item final">
                      <span>Balance Due</span>
                      <strong>{money(r.invoiceBalanceDuePaise!)}</strong>
                    </div>
                  </div>
                </div>
              )}

              <div className="p-remarks">
                <div className="p-remarks-title">Settlement Note</div>
                <div className="p-remarks-text">{r.settlementNote}</div>
              </div>
            </>
          ) : (
            <div className="mt-2 text-[8.5px] italic" style={{ color: "#7c7467" }}>
              Continued on the next sheet.
            </div>
          )}
        </div>

        <footer className="receipt-foot">
          <div className="p-footer-disclaimer">
            This is a computer-generated old gold purchase record.
            <br />
            Valuation and settlement details are recorded for reference.
          </div>
          <div className="p-footer-center">{header.texts.oldGoldSlogan}</div>
          <div className="p-signature">
            <div className="p-signature-line">Authorised Signatory</div>
          </div>
        </footer>
      </div>
    </div>
  );
}

/** The old gold receipt as printed: one A5 landscape page per sheet/copy. */
export function OldGoldSheets({ r, header, labels }: { r: OldGoldResponse; header: Header; labels: string[] }) {
  // The starting room is a guess. After layout, a block whose content does not fit gives up one unit and the rows are placed again.
  const [caps, setCaps] = useState({ cont: 8, last: 3 });
  const pages = paginateByUnits(r.rows, (x) => rowUnits(x.description, 30), caps.cont, caps.last);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const mains = root.current?.querySelectorAll<HTMLElement>("[data-receipt-main]");
    if (!mains) return;
    let last = false;
    let cont = false;
    mains.forEach((m) => {
      if (m.scrollHeight > m.clientHeight + 1) (m.dataset.receiptLast === "1" ? (last = true) : (cont = true));
    });
    if (last || cont) setCaps((c) => ({ cont: cont ? Math.max(1, c.cont - 1) : c.cont, last: last ? Math.max(1, c.last - 1) : c.last }));
  }, [caps, r, header]);

  const blocks = labels.flatMap((label) =>
    pages.map((rows, i) => (
      <OldGoldBlock key={`${label}-${i}`} r={r} header={header} copyLabel={label} rows={rows} partNo={i + 1} partCount={pages.length} isLast={i === pages.length - 1} />
    )),
  );
  return (
    <div ref={root} style={{ display: "contents" }}>
      {blocks}
    </div>
  );
}

/** A5 receipts: each copy renders on its own A5 landscape page. */
export function ReceiptSheet({ labels, render }: { labels: string[]; render: (label: string) => ReactNode }) {
  return (
    <>
      {labels.map((label, i) => (
        <Fragment key={`${label}-${i}`}>{render(label)}</Fragment>
      ))}
    </>
  );
}

const REFUND_MODE_LABEL: Record<RefundVoucher["mode"], string> = { cash: "Cash", upi: "UPI", bank_transfer: "Bank Transfer", cheque: "Cheque" };
const REFUND_REF_PREFIX: Record<RefundVoucher["mode"], string> = { cash: "Ref:", upi: "Txn:", bank_transfer: "UTR:", cheque: "Cheque No.:" };

/** Refund voucher (feedback 5 Dec 2026) on A5 landscape paper, in the same design as the payment receipt. From stored data only. */
export function RefundVoucherSheet({ v, header, copyLabel }: { v: RefundVoucher; header: Header; copyLabel: string }) {
  return (
    <div className="receipt-a5 receipt-a5--payment">
      {v.reversed && <div className="void-stamp small">REVERSED</div>}
      <div className="receipt-col">
        <div className="receipt-main">
          <header className="p-header">
            <div>
              <Brand header={header} />
              <ShopDetails header={header} />
            </div>
            <div className="p-receipt-title">
              <div className="p-copy-label">{copyLabel}</div>
              <h1>Refund Voucher</h1>
              <div className="p-decorative-rule" />
              <p>Money Paid Back</p>
            </div>
          </header>

          <div className="p-meta">
            <div className="p-meta-box">
              <div className="label">Refund Number</div>
              <div className="value">{v.refundNo ?? "-"}</div>
            </div>
            <div className="p-meta-box">
              <div className="label">Refund Date</div>
              <div className="value">{niceDate(v.date)}</div>
            </div>
          </div>

          <div className="p-customer">
            <div className="p-customer-head">
              <div className="p-card-label">Paid To (Customer Details)</div>
              <div className="p-customer-badge">Refund</div>
            </div>
            <div className="p-customer-layout">
              <div className="p-customer-primary">
                <div className="p-customer-name">{v.customer.name}</div>
                <div className="p-customer-address">{v.customer.address || "INDIA"}</div>
              </div>
              <div className="p-customer-grid">
                {v.customer.mobile && (
                  <div className="p-c-field">
                    <span className="p-c-label">Contact / Mobile</span>
                    <span className="p-c-val">{v.customer.mobile}</span>
                  </div>
                )}
                {v.customer.pan && (
                  <div className="p-c-field">
                    <span className="p-c-label">PAN Number</span>
                    <span className="p-c-val">{v.customer.pan}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="p-section-head">
            <h2>Refund Details</h2>
            <span>Refund Record</span>
          </div>

          <table className="p-receipt-table">
            <thead>
              <tr>
                <th style={{ width: "33%" }}>Particular</th>
                <th style={{ width: "27%" }}>Paid Back By</th>
                <th style={{ width: "22%" }}>Against Receipt</th>
                <th className="right" style={{ width: "18%" }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <strong>Refund of money received</strong>
                  {v.orderNo && <div className="p-ref-sub">Order {v.orderNo}</div>}
                </td>
                <td>
                  <span>{REFUND_MODE_LABEL[v.mode]}</span>
                  {v.reference && (
                    <div className="p-ref-sub">
                      {REFUND_REF_PREFIX[v.mode]} {v.reference}
                    </div>
                  )}
                </td>
                <td>
                  {v.receiptNo ?? "-"}
                  <div className="p-ref-sub">dated {niceDate(v.receiptDate)}</div>
                </td>
                <td className="right">{money(v.amountPaise)}</td>
              </tr>
            </tbody>
          </table>

          <div className="p-pay-amount-card">
            <div>
              <div className="p-pay-amount-label">Total Amount Refunded</div>
              <div className="p-pay-amount-main">
                <span className="currency">₹</span>
                <span className="figure">{formatMoney(v.amountPaise).replace(/^₹\s*/, "")}</span>
              </div>
            </div>
          </div>

          <div className="p-amount-words">
            <div className="p-words-title">Amount in Words</div>
            <div className="p-words-text">{amountInWords(v.amountPaise)}</div>
          </div>

          {v.remarks && (
            <div className="p-remarks">
              <div className="p-remarks-title">Remarks</div>
              <div className="p-remarks-text">{v.remarks}</div>
            </div>
          )}
        </div>

        <footer className="receipt-foot">
          <div className="p-footer-disclaimer">Refund voucher acknowledges money paid back to the customer; it is not a tax invoice.</div>
          <div className="p-signature">
            <div className="p-signature-line">Customer's Signature</div>
          </div>
          <div className="p-signature">
            <div className="p-signature-line">Authorised Signatory</div>
          </div>
        </footer>
      </div>
    </div>
  );
}
