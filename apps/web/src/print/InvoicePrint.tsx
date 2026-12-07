import { Fragment, useLayoutEffect, useRef, useState } from "react";
import {
  amountInWords,
  formatMoney,
  formatRoundOffPrint,
  formatWeightPrint,
  metalLine,
  paginateInvoiceFronts,
  rowUnits,
  type InvoiceResponse,
  type PaymentKind,
  type SettlementLine,
  type SettlementResponse,
} from "@jewellery/shared";
import { Brand, ShopDetails, money, type Header } from "./common";

/** The calculation stored with the invoice (spec 012 R14). Only the fields printed here. */
export type StoredCalc = {
  taxMode: "intra" | "inter";
  roundOffPaise: number;
  payablePaise: number;
  groups: { gstRateBps: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }[];
};

const percent = (bps: number) => `${bps / 100}%`;

export function niceDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
}

export type InvoiceSheetsProps = { invoice: InvoiceResponse; settlement: SettlementResponse | null; header: Header; copyLabel: string; duplexBlankBacks?: boolean };

/**
 * One copy of the invoice: the tax invoice front on each page, and the settlement page as the back of the last page.
 * Blank backs after continuation pages are omitted by default so PDF exports never contain empty pages; pass `duplexBlankBacks` for physical duplex alignment.
 */
export function InvoiceSheets({ invoice, settlement, header, copyLabel, duplexBlankBacks = false }: InvoiceSheetsProps) {
  const calc = invoice.calc as StoredCalc;
  // Feedback point 8: rows go on pages by their height. The starting room is a guess; after the page is laid out, any page whose
  // content does not fit gives up one unit and the rows are placed again, until nothing is cut off or overlaps the footer.
  const [caps, setCaps] = useState({ cont: 14, last: 9 });
  const pages = paginateInvoiceFronts(invoice.lines, (l) => rowUnits(l.description), caps.cont, caps.last);
  const last = pages.length - 1;
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const mains = root.current?.querySelectorAll<HTMLElement>("[data-front-main]");
    if (!mains) return;
    let tooFullLast = false;
    let tooFullCont = false;
    mains.forEach((m) => {
      if (m.scrollHeight > m.clientHeight + 1) (m.dataset.frontLast === "1" ? (tooFullLast = true) : (tooFullCont = true));
    });
    if (tooFullLast || tooFullCont) {
      setCaps((c) => ({ cont: tooFullCont ? Math.max(1, c.cont - 1) : c.cont, last: tooFullLast ? Math.max(1, c.last - 1) : c.last }));
    }
  }, [caps, invoice, header, settlement]);
  // Spec 019c Q95: a sale whose rate is not fixed has no amounts to print, and no settlement page.
  const pending = invoice.rateStatus === "pending";
  return (
    <div ref={root} style={{ display: "contents" }}>
      {pages.map((rows, i) => (
        <Fragment key={i}>
          <FrontPage invoice={invoice} calc={calc} header={header} copyLabel={copyLabel} rows={rows} pageNo={i + 1} isLast={i === last} pending={pending} />
          {i === last && !pending ? <SettlementPage invoice={invoice} calc={calc} header={header} settlement={settlement} /> : duplexBlankBacks ? <div className="page" /> : null}
        </Fragment>
      ))}
    </div>
  );
}

type Lines = InvoiceResponse["lines"];

function FrontPage({
  invoice,
  calc,
  header,
  copyLabel,
  rows,
  pageNo,
  isLast,
  pending = false,
}: {
  invoice: InvoiceResponse;
  calc: StoredCalc;
  header: Header;
  copyLabel: string;
  rows: Lines;
  pageNo: number;
  isLast: boolean;
  pending?: boolean;
}) {
  const showMetal = header.print?.showMetalLine !== false;
  return (
    <div className="page">
      {invoice.voidedAt && <div className="void-stamp">VOID</div>}
      <div className="front-col">
        <div className="front-main" data-front-main data-front-last={isLast ? "1" : "0"}>
          <header className="p-header">
            <div>
              <Brand header={header} />
              <ShopDetails header={header} />
            </div>
            <div className="p-invoice-title">
              <div className="p-copy-label">{copyLabel}</div>
              <h1>Tax Invoice</h1>
              <div className="p-decorative-rule" style={{ marginLeft: "auto" }} />
              <p>GST Registered Invoice</p>
              <div className="p-page-number">Page {pageNo}</div>
            </div>
          </header>

          <div className="p-meta">
            <div className="p-meta-box">
              <div className="label">Invoice Number</div>
              <div className="value">
                {invoice.invoiceNo}
                {invoice.revisionNo > 1 && <span style={{ fontSize: "9px", fontWeight: 500, marginLeft: "6px", color: "#7c7467" }}>(Revised v{invoice.revisionNo})</span>}
              </div>
            </div>
            <div className="p-meta-box">
              <div className="label">Invoice Date</div>
              <div className="value">{niceDate(invoice.invoiceDate)}</div>
            </div>
          </div>

          <div className="p-customer">
            <div className="p-customer-head">
              <div className="p-card-label">Billed To (Customer Details)</div>
              <div className="p-customer-badge">Retail Buyer / Consumer</div>
            </div>
            <div className="p-customer-layout">
              <div className="p-customer-primary">
                <div className="p-customer-name">{invoice.customerName}</div>
                <div className="p-customer-address">{invoice.customerAddress || "INDIA"}</div>
              </div>
              <div className="p-customer-grid">
                {invoice.customerMobile && (
                  <div className="p-c-field">
                    <span className="p-c-label">Contact / Mobile</span>
                    <span className="p-c-val">{invoice.customerMobile}</span>
                  </div>
                )}
                {invoice.customerPan && (
                  <div className="p-c-field">
                    <span className="p-c-label">PAN Number</span>
                    <span className="p-c-val">{invoice.customerPan}</span>
                  </div>
                )}
                {invoice.customerAadhaar && (
                  <div className="p-c-field">
                    <span className="p-c-label">Aadhaar / ID Ref</span>
                    <span className="p-c-val">{invoice.customerAadhaar}</span>
                  </div>
                )}
                {invoice.customerNo && (
                  <div className="p-c-field">
                    <span className="p-c-label">Customer Ref.</span>
                    <span className="p-c-val">{invoice.customerNo}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="p-section-head">
            <h2>Particulars</h2>
            <span>Goods &amp; Services</span>
          </div>

          <table className="p-items">
            <thead>
              <tr>
                <th style={{ width: "4%" }} className="center">#</th>
                <th style={{ width: "26%" }}>Description</th>
                <th style={{ width: "10%" }} className="center">HSN/SAC</th>
                <th style={{ width: "10%" }} className="center">Purity</th>
                <th style={{ width: "10%" }} className="right">Gross Wt.</th>
                <th style={{ width: "10%" }} className="right">Nett Wt.</th>
                <th style={{ width: "9%" }} className="right">Wast./Pol.</th>
                <th style={{ width: "11%" }} className="right">Rate</th>
                <th style={{ width: "10%" }} className="right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.lineNo}>
                  <td className="center">{l.lineNo}</td>
                  <td>
                    <div className="p-item-name">{l.description || "Item"}</div>
                    {showMetal && <div className="p-item-note">{metalLine(l.purity, l.hsn)}</div>}
                  </td>
                  <td className="center">{l.hsn}</td>
                  <td className="center">{l.purity}</td>
                  <td className="right">{formatWeightPrint(l.grossWeightMg)} g</td>
                  <td className="right">{formatWeightPrint(l.netWeightMg)} g</td>
                  <td className="right">{l.polishMg > 0 ? `${formatWeightPrint(l.polishMg)} g` : "—"}</td>
                  <td className="right">{pending ? "to be fixed" : `${formatMoney(l.displayRatePaisePerGram)}/g`}</td>
                  <td className="right">
                    {pending ? "—" : money(l.amountPaise)}
                    {!pending && l.pricingMode === "separate" && l.stoneAmountPaise > 0 && (
                      <div className="p-item-note">incl. stone {money(l.stoneAmountPaise)}</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {isLast && pending ? (
            <div className="mt-4 border border-dashed p-3 text-[9.5px]" style={{ borderColor: "var(--print-gold)" }}>
              <div className="label">Rate and amount to be fixed when paid</div>
              <p className="mt-1 leading-snug">
                No amount is payable on this sheet. The gold rate of the day of payment, the GST and the total are written on the final invoice when the customer pays.
              </p>
            </div>
          ) : isLast ? (
            <>
              <div className="p-invoice-summary">
                <div className="p-left-summary-col">
                  <div className="p-note-panel">
                    <div className="p-note-title">Invoice Note &amp; Tax Structure</div>
                    <div className="p-note-text">{header.texts.invoiceNote}</div>
                  </div>

                  <div className="p-totals-words">
                    <div className="p-words-title">Amount in Words</div>
                    <div className="p-words-text">{amountInWords(calc.payablePaise)}</div>
                  </div>
                </div>

                <div className="p-totals">
                  <div className="p-total-heading">GST Invoice Summary</div>
                  {invoice.discountPaise > 0 && (
                    <div className="p-total-row">
                      <span>Discount before GST</span>
                      <strong>− {money(invoice.discountPaise)}</strong>
                    </div>
                  )}
                  {calc.groups.map((g, idx) => (
                    <Fragment key={g.gstRateBps}>
                      {idx > 0 && <div className="p-divider" />}
                      <div className="p-total-row">
                        <span>{g.gstRateBps === 500 ? `Taxable Job Work (${percent(g.gstRateBps)})` : `Taxable Goods Value (${percent(g.gstRateBps)})`}</span>
                        <strong>{money(g.taxablePaise)}</strong>
                      </div>
                      {calc.taxMode === "intra" ? (
                        <>
                          <div className="p-total-row">
                            <span>CGST @ {percent(g.gstRateBps / 2)}</span>
                            <strong>{money(g.cgstPaise)}</strong>
                          </div>
                          <div className="p-total-row">
                            <span>SGST @ {percent(g.gstRateBps / 2)}</span>
                            <strong>{money(g.sgstPaise)}</strong>
                          </div>
                        </>
                      ) : (
                        <div className="p-total-row">
                          <span>IGST @ {percent(g.gstRateBps)}</span>
                          <strong>{money(g.igstPaise)}</strong>
                        </div>
                      )}
                    </Fragment>
                  ))}
                  <div className="p-divider" />
                  <div className="p-total-row">
                    <span>Round Off</span>
                    <strong>{formatRoundOffPrint(calc.roundOffPaise)}</strong>
                  </div>

                  <div className="p-grand-total-card">
                    <div className="p-gt-top">
                      <span className="p-gt-label">Total invoice value</span>
                      <span className="p-gt-pill">All Taxes Inc.</span>
                    </div>
                    <div className="p-gt-main">
                      <span className="p-gt-currency">₹</span>
                      <span className="p-gt-figure">{formatMoney(calc.payablePaise).replace(/^₹\s*/, "")}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-callout">
                <strong>Settlement details are printed on the reverse side.</strong>
                <span>Quote Invoice No. {invoice.invoiceNo} for all future payments.</span>
              </div>
            </>
          ) : (
            <div className="mt-3 text-[9.5px] italic" style={{ color: "#7c7467" }}>
              Continued on the next page.
            </div>
          )}
        </div>

        <div className="front-foot">
          {isLast && (
            <div className="p-info">
              <div className="p-info-box">
                <div className="p-info-title">Bank / Payment Details</div>
                <BankLines header={header} />
              </div>

              <div className="p-info-box">
                <div className="p-info-title">Terms &amp; Conditions</div>
                <div className="p-info-text">
                  {(header.texts.invoiceTerms.length > 0
                    ? header.texts.invoiceTerms
                    : [
                        "Quote invoice number with every subsequent payment.",
                        "Certified 100% hallmarked jewellery as per BIS guidelines.",
                        "Balance amount is payable as per the agreed arrangement.",
                      ]
                  ).map((t, i) => (
                    <div key={i}>
                      {i + 1}. {t}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <footer className="p-footer">
            <div className="p-footer-disclaimer">This is a computer-generated tax invoice.</div>
            <div className="p-signature">
              <div className="p-signature-line">Authorised Signatory</div>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}

function settlementKindOf(l: SettlementLine): PaymentKind {
  if (l.kind) return l.kind;
  if (l.type === "Old gold") return "old_gold";
  if (l.type === "Advance" || l.type === "Opening advance") return "advance";
  return "invoice_payment";
}

function SettlementPage({
  invoice,
  calc,
  header,
  settlement,
}: {
  invoice: InvoiceResponse;
  calc: StoredCalc;
  header: Header;
  settlement: SettlementResponse | null;
}) {
  const lines = settlement?.lines ?? [];
  const creditLines = settlement?.creditLines ?? [];
  const balance = settlement?.balanceDuePaise ?? calc.payablePaise;

  const oldGoldLines = lines.filter((l) => settlementKindOf(l) === "old_gold");
  const advanceLines = lines.filter((l) => {
    const k = settlementKindOf(l);
    return k === "advance" || k === "opening_advance";
  });
  const paymentLines = lines.filter((l) => {
    const k = settlementKindOf(l);
    return k === "at_sale" || k === "invoice_payment";
  });

  const oldGoldTotal = oldGoldLines.reduce((s, l) => s + l.amountPaise, 0);
  const advanceTotal = advanceLines.reduce((s, l) => s + l.amountPaise, 0);
  const paymentTotal = paymentLines.reduce((s, l) => s + l.amountPaise, 0);
  const creditTotal = creditLines.reduce((s, c) => s + c.amountPaise, 0);
  const writeOffTotal = (settlement?.writeOffLines ?? []).reduce((s, w) => s + w.amountPaise, 0);
  const received = settlement?.receivedPaise ?? oldGoldTotal + advanceTotal + paymentTotal + creditTotal + writeOffTotal;

  const oldGoldRefs = [...new Set(oldGoldLines.map((l) => l.reference).filter((r) => r && r !== "-"))].join(", ");
  const orderRefs = [...new Set(lines.map((l) => l.orderNo).filter((r): r is string => Boolean(r)))].join(", ");
  const advanceRefs = [...new Set(advanceLines.map((l) => l.receiptNo ?? l.reference).filter((r) => r && r !== "-"))].join(", ");
  const paymentRefs = [...new Set(paymentLines.map((l) => l.receiptNo ?? l.reference).filter((r) => r && r !== "-"))].join(", ");
  const hasAnySettlement = lines.length > 0 || creditLines.length > 0 || writeOffTotal > 0;
  const refBoxes = [
    { label: "Old Gold Receipt", value: oldGoldRefs },
    { label: "Order / Job Reference", value: orderRefs },
    { label: "Advance Reference", value: advanceRefs },
    { label: "Payment Reference", value: paymentRefs },
  ].filter((b) => Boolean(b.value));

  return (
    <div className="page">
      <div>
        <div className="p-back-title">
          <div>
            <h1>Settlement and Payment Record</h1>
            <div className="p-decorative-rule" />
            <div className="p-back-sub">Reverse side · Linked to the tax invoice</div>
          </div>
          <div className="p-back-meta">
            Invoice No.: <strong>{invoice.invoiceNo}</strong>
            <br />
            Invoice Date: <strong>{niceDate(invoice.invoiceDate)}</strong>
            <br />
            Customer: <strong>{invoice.customerName}</strong>
            <div className="p-page-number">Page 1</div>
          </div>
        </div>

        {/* OLD GOLD */}
        {oldGoldLines.length > 0 && (
          <div className="p-back-section">
            <div className="p-back-section-head">
              <h2>Old Gold / Old Jewellery</h2>
              <span>Settlement adjustment</span>
            </div>
            <div className="p-back-content">
              <table className="p-data-table">
                <thead>
                  <tr>
                    <th style={{ width: "24%" }}>Date</th>
                    <th>Reference / Receipt No.</th>
                    <th className="right" style={{ width: "26%" }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {oldGoldLines.map((l) => (
                    <tr key={l.allocationId}>
                      <td>{niceDate(l.date)}</td>
                      <td>
                        {l.reference}
                        {l.fromCustomer ? ` (of ${l.fromCustomer})` : ""}
                      </td>
                      <td className="right">{money(l.amountPaise)}</td>
                    </tr>
                  ))}
                  <tr className="p-settlement-table-total">
                    <td colSpan={2}>Total old gold value</td>
                    <td className="right">{money(oldGoldTotal)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ADVANCE */}
        {advanceLines.length > 0 && (
          <div className="p-back-section">
            <div className="p-back-section-head">
              <h2>Advance Payments</h2>
              <span>Received before / against sale</span>
            </div>
            <div className="p-back-content">
              <table className="p-data-table">
                <thead>
                  <tr>
                    <th style={{ width: "18%" }}>Date</th>
                    <th style={{ width: "16%" }}>Mode</th>
                    <th style={{ width: "25%" }}>Reference / Transaction No.</th>
                    <th style={{ width: "21%" }}>Type</th>
                    <th className="right" style={{ width: "20%" }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {advanceLines.map((l) => (
                    <tr key={l.allocationId}>
                      <td>{niceDate(l.date)}</td>
                      <td>{l.mode}</td>
                      <td>
                        {l.reference}
                        {l.fromCustomer ? ` (of ${l.fromCustomer})` : ""}
                      </td>
                      <td>{l.type}</td>
                      <td className="right">{money(l.amountPaise)}</td>
                    </tr>
                  ))}
                  <tr className="p-settlement-table-total">
                    <td colSpan={4}>Total advance payments</td>
                    <td className="right">{money(advanceTotal)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* PAYMENTS RECEIVED */}
        {(paymentLines.length > 0 || !hasAnySettlement) && (
          <div className="p-back-section">
            <div className="p-back-section-head">
              <h2>Payments Received</h2>
              <span>At Sale / Post-Delivery Receipts</span>
            </div>
            <div className="p-back-content">
              <table className="p-data-table">
                <thead>
                  <tr>
                    <th style={{ width: "18%" }}>Date</th>
                    <th style={{ width: "18%" }}>Mode</th>
                    <th style={{ width: "25%" }}>Reference / Transaction No.</th>
                    <th style={{ width: "19%" }}>Type</th>
                    <th className="right" style={{ width: "20%" }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {paymentLines.map((l) => (
                    <tr key={l.allocationId}>
                      <td>{niceDate(l.date)}</td>
                      <td>{l.mode}</td>
                      <td>
                        {l.reference}
                        {l.fromCustomer ? ` (of ${l.fromCustomer})` : ""}
                      </td>
                      <td>{l.type}</td>
                      <td className="right">{money(l.amountPaise)}</td>
                    </tr>
                  ))}
                  {paymentLines.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ color: "#7c7467" }}>Nothing received yet</td>
                    </tr>
                  )}
                  <tr className="p-settlement-table-total">
                    <td colSpan={4}>Total payments received</td>
                    <td className="right">{money(paymentTotal)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* REFERENCES */}
        {refBoxes.length > 0 && (
          <div className="p-reference-grid" style={{ gridTemplateColumns: `repeat(${refBoxes.length}, minmax(0, 1fr))` }}>
            {refBoxes.map((b) => (
              <div className="p-reference-box" key={b.label}>
                <div className="label">{b.label}</div>
                <div className="p-reference-value">{b.value}</div>
              </div>
            ))}
          </div>
        )}

        {/* FINAL SETTLEMENT */}
        <div className="p-settlement-final">
          <div className="p-settlement-note">
            <strong>Settlement Note</strong>
            <br />
            {header.texts.settlementNote}
            {(settlement?.autoNote ?? []).map((n) => (
              <div key={n} style={{ marginTop: "4px" }}>{n}</div>
            ))}
            {settlement?.remarks && (
              <div style={{ marginTop: "6px" }}>
                <strong>Remarks:</strong> {settlement.remarks}
              </div>
            )}
          </div>

          <div className="p-settlement-total">
            <div className="p-settle-row">
              <span>Invoice Value</span>
              <strong>{money(calc.payablePaise)}</strong>
            </div>
            {oldGoldTotal > 0 && (
              <div className="p-settle-row">
                <span>Less: Old Gold / Jewellery</span>
                <strong>{money(oldGoldTotal)}</strong>
              </div>
            )}
            {advanceTotal > 0 && (
              <div className="p-settle-row">
                <span>Less: Advance Received</span>
                <strong>{money(advanceTotal)}</strong>
              </div>
            )}
            {paymentTotal > 0 && (
              <div className="p-settle-row">
                <span>Less: Payments Received</span>
                <strong>{money(paymentTotal)}</strong>
              </div>
            )}
            {creditTotal > 0 && (
              <div className="p-settle-row">
                <span>Less: Credit Notes / Sales Returns</span>
                <strong>{money(creditTotal)}</strong>
              </div>
            )}
            {writeOffTotal > 0 && (
              <div className="p-settle-row">
                <span>Less: Short Payment Written Off</span>
                <strong>{money(writeOffTotal)}</strong>
              </div>
            )}
            {received > 0 && (
              <div className="p-settle-row">
                <span><strong>Total Received / Adjusted</strong></span>
                <strong>{money(received)}</strong>
              </div>
            )}
            <div className="p-settle-divider" />
            <div className="p-balance-box">
              <span>Balance Due</span>
              <span>{money(balance)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="p-back-signature">
        <div className="p-signature-line">Authorised Signatory</div>
      </div>
    </div>
  );
}

function BankLines({ header }: { header: Header }) {
  const bk = header.bank;
  const parts = [
    bk.accountName && `Account Name: ${bk.accountName}`,
    bk.bankName && `Bank Name: ${bk.bankName}`,
    bk.accountNo && `A/C No.: ${bk.accountNo}`,
    bk.ifsc && `IFSC: ${bk.ifsc}`,
    bk.upiId && `UPI ID: ${bk.upiId}`,
  ].filter((l): l is string => Boolean(l));
  if (parts.length === 0) return <div className="p-info-text">—</div>;
  return (
    <div className="p-info-text">
      {parts.map((l) => (
        <div key={l}>{l}</div>
      ))}
    </div>
  );
}
