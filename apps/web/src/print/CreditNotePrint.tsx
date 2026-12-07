import { Fragment } from "react";
import { amountInWords, formatMoney, formatRoundOffPrint, type CreditNoteDetail } from "@jewellery/shared";
import { Brand, ShopDetails, money, type Header } from "./common";
import { niceDate } from "./InvoicePrint";

/**
 * Spec 019d section 4, restyled (feedback 5 Dec 2026) to look exactly like the tax invoice: the same header, number and
 * date boxes, customer box, items table, GST summary and amount card, and the same footer. From the stored data only;
 * nothing is recalculated.
 */
export function CreditNoteSheet({ note, header }: { note: CreditNoteDetail; header: Header }) {
  const half = Math.floor(note.taxPaise / 2);
  const rate = note.lines[0]?.gstRateBps;
  const rateLabel = (bps: number) => `${bps / 100}%`;
  return (
    <div className="page">
      {note.voidedAt && <div className="void-stamp">VOID</div>}
      <div className="front-col">
        <div className="front-main">
          <header className="p-header">
            <div>
              <Brand header={header} />
              <ShopDetails header={header} />
            </div>
            <div className="p-invoice-title">
              <h1>Credit Note</h1>
              <div className="p-decorative-rule" style={{ marginLeft: "auto" }} />
              <p>Against Tax Invoice {note.invoiceNo}</p>
            </div>
          </header>

          <div className="p-meta">
            <div className="p-meta-box">
              <div className="label">Credit Note Number</div>
              <div className="value">{note.cnNo}</div>
            </div>
            <div className="p-meta-box">
              <div className="label">Credit Note Date</div>
              <div className="value">{niceDate(note.cnDate)}</div>
            </div>
          </div>

          <div className="p-customer">
            <div className="p-customer-head">
              <div className="p-card-label">Credited To (Customer Details)</div>
              <div className="p-customer-badge">Against {note.invoiceNo}</div>
            </div>
            <div className="p-customer-layout">
              <div className="p-customer-primary">
                <div className="p-customer-name">{note.customer.name}</div>
                <div className="p-customer-address">{note.customer.address || "INDIA"}</div>
              </div>
              <div className="p-customer-grid">
                {note.customer.mobile && (
                  <div className="p-c-field">
                    <span className="p-c-label">Contact / Mobile</span>
                    <span className="p-c-val">{note.customer.mobile}</span>
                  </div>
                )}
                {note.customer.pan && (
                  <div className="p-c-field">
                    <span className="p-c-label">PAN Number</span>
                    <span className="p-c-val">{note.customer.pan}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="p-section-head">
            <h2>Particulars</h2>
            <span>Goods &amp; Services returned or reduced</span>
          </div>

          <table className="p-items">
            <thead>
              <tr>
                <th style={{ width: "6%" }} className="center">#</th>
                <th style={{ width: "50%" }}>Description</th>
                <th style={{ width: "12%" }} className="center">HSN/SAC</th>
                <th style={{ width: "12%" }} className="center">GST</th>
                <th style={{ width: "20%" }} className="right">Taxable Value</th>
              </tr>
            </thead>
            <tbody>
              {note.lines.map((l) => (
                <tr key={l.lineNo}>
                  <td className="center">{l.lineNo}</td>
                  <td>
                    <div className="p-item-name">{l.description || "Goods"}</div>
                  </td>
                  <td className="center">{l.hsn}</td>
                  <td className="center">{rateLabel(l.gstRateBps)}</td>
                  <td className="right">{money(l.taxablePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="p-invoice-summary">
            <div className="p-left-summary-col">
              <div className="p-note-panel">
                <div className="p-note-title">Reason for this credit note</div>
                <div className="p-note-text">{note.reason || "-"}</div>
              </div>
              <div className="p-totals-words">
                <div className="p-words-title">Amount in Words</div>
                <div className="p-words-text">{amountInWords(note.amountPaise)}</div>
              </div>
            </div>

            <div className="p-totals">
              <div className="p-total-heading">Credit Note Summary</div>
              <div className="p-total-row">
                <span>Taxable Value{rate !== undefined && note.lines.every((l) => l.gstRateBps === rate) ? ` (${rateLabel(rate)})` : ""}</span>
                <strong>{money(note.taxablePaise)}</strong>
              </div>
              {note.taxMode === "intra" ? (
                <Fragment>
                  <div className="p-total-row">
                    <span>CGST</span>
                    <strong>{money(half)}</strong>
                  </div>
                  <div className="p-total-row">
                    <span>SGST</span>
                    <strong>{money(note.taxPaise - half)}</strong>
                  </div>
                </Fragment>
              ) : (
                <div className="p-total-row">
                  <span>IGST</span>
                  <strong>{money(note.taxPaise)}</strong>
                </div>
              )}
              <div className="p-divider" />
              <div className="p-total-row">
                <span>Round Off</span>
                <strong>{formatRoundOffPrint(note.roundOffPaise)}</strong>
              </div>

              <div className="p-grand-total-card">
                <div className="p-gt-top">
                  <span className="p-gt-label">Total credit value</span>
                  <span className="p-gt-pill">All Taxes Inc.</span>
                </div>
                <div className="p-gt-main">
                  <span className="p-gt-currency">₹</span>
                  <span className="p-gt-figure">{formatMoney(note.amountPaise).replace(/^₹\s*/, "")}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="p-callout">
            <strong>Credited against Tax Invoice {note.invoiceNo}.</strong>
            <span>Quote Credit Note No. {note.cnNo} for any future reference.</span>
          </div>
        </div>

        <div className="front-foot">
          <footer className="p-footer">
            <div className="p-footer-disclaimer">This is a computer-generated credit note.</div>
            <div className="p-signature">
              <div className="p-signature-line">Authorised Signatory</div>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
