import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { InvoiceResult } from "@jewellery/calc";
import { formatMoney, formatPerGram, formatWeightGrams, type InvoiceHistoryEntry, type InvoiceResponse, type OldGoldResponse, type PaymentResponse } from "@jewellery/shared";
import { ApiError } from "../api";
import { Alert, Field, Modal, btnPrimary, btnSecondary, inputClass, pcOnly } from "../customers/ui";
import { navigate } from "../router";
import { niceDate } from "../rates/api";
import Breakdown from "./Breakdown";
import { getInvoice, getInvoiceHistory, voidInvoice } from "./api";
import { FixRateDialog, PendingNote, ReceiveOnSaleDialog } from "./PendingRate";
import { getApplicable } from "../rates/api";
import ReceiveDialog from "../payments/ReceiveDialog";
import OldGoldAdjustDialog from "../oldgold/OldGoldAdjustDialog";
import SettlementTab from "../settlement/SettlementTab";
import CreditNoteDialog from "../creditNotes/CreditNoteDialog";
import { takeOpenOnLoad } from "../quick/openOnLoad";
import { formatMoney as fm } from "@jewellery/shared";
import { useAuth } from "../auth";
import WhatsAppLink from "../whatsapp/WhatsAppLink";
import { billMessage } from "../whatsapp/links";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const PART_LABEL: Record<string, string> = { date: "Date", customer: "Customer", taxMode: "Tax mode", reverseCharge: "Reverse charge", remarks: "Remarks", lines: "Lines" };

function History({ id, current, onOpen }: { id: string; current: number; onOpen: (rev: number) => void }) {
  const [items, setItems] = useState<InvoiceHistoryEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    getInvoiceHistory(id)
      .then((r) => setItems(r.items))
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load history"));
  }, [id, current]);
  if (err) return <Alert>{err}</Alert>;
  if (!items) return <p className="text-sm text-stone-500">Loading...</p>;
  if (items.length === 0) return <p className="text-stone-500">No changes yet. This invoice has never been edited.</p>;
  return (
    <ol className="flex flex-col gap-3">
      {items.map((h) => (
        <li key={h.revisionNo} className="bg-white border border-stone-200 rounded-xl p-4 text-sm">
          <p className="text-stone-500">
            {when(h.at)}, version {h.revisionNo} replaced{h.reason ? ` - "${h.reason}"` : ""}
          </p>
          <p className="mt-1">
            Changed: {h.changes.map((c) => PART_LABEL[c] ?? c).join(", ") || "nothing visible"}. Payable{" "}
            <span className="line-through text-stone-500">{formatMoney(h.fromPayablePaise)}</span> to {formatMoney(h.toPayablePaise)}.
          </p>
          <button className="underline mt-1" onClick={() => onOpen(h.revisionNo)}>
            View version {h.revisionNo}
          </button>
        </li>
      ))}
    </ol>
  );
}

function VoidDialog({ inv, onClose, onDone }: { inv: InvoiceResponse; onClose: () => void; onDone: (i: InvoiceResponse) => void }) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return setErr("Please give a reason");
    setBusy(true);
    try {
      onDone(await voidInvoice(inv.id, reason.trim()));
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : "Something went wrong");
      setBusy(false);
    }
  }
  return (
    <Modal title={`Void ${inv.invoiceNo}?`} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-sm text-stone-600">A voided invoice keeps its number and stays in the list, marked voided. It cannot be edited or brought back. Make a new invoice instead.</p>
        <Field label="Reason *">
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
        </Field>
        {err && <Alert>{err}</Alert>}
        <div className="flex gap-2 justify-end">
          <button type="button" className={btnSecondary} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={btnPrimary} disabled={busy}>
            Void invoice
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function InvoicePage({ id }: { id: string }) {
  const { can } = useAuth();
  const [inv, setInv] = useState<InvoiceResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Feedback point 13: coming back from a form that was opened from the settlement page lands on the settlement page again.
  const [tab, setTab] = useState<"details" | "settlement" | "history">(() => {
    try {
      return sessionStorage.getItem(`invoiceTab:${id}`) === "settlement" ? "settlement" : "details";
    } catch {
      return "details";
    }
  });
  useEffect(() => {
    try {
      sessionStorage.removeItem(`invoiceTab:${id}`);
    } catch {
      /* only a convenience */
    }
  }, [id]);
  const [voiding, setVoiding] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [adjustingOldGold, setAdjustingOldGold] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const openCreditNote = useRef(takeOpenOnLoad("creditnote"));
  useEffect(() => {
    if (inv && openCreditNote.current) {
      openCreditNote.current = false;
      if (!inv.voidedAt && inv.rateStatus !== "pending" && can("invoices.edit")) setCrediting(true);
    }
  }, [inv]);
  const [settlementTick, setSettlementTick] = useState(0);
  const [actionNotice, setActionNotice] = useState<{ text: string; href?: string; linkLabel?: string; printHref?: string } | null>(null);
  // Default payment timing: "At time of delivery" right after generating a new invoice; "Later payment" when opened later.
  const [justCreated] = useState(() => {
    try {
      const flag = sessionStorage.getItem("justCreatedInvoice") === id;
      if (flag) sessionStorage.removeItem("justCreatedInvoice");
      return flag;
    } catch {
      return false;
    }
  });
  // Spec 019c: the pending-rate dialogs.
  const [receivingOnSale, setReceivingOnSale] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [today, setToday] = useState("");
  useEffect(() => {
    getApplicable().then((a) => setToday(a.date)).catch(() => undefined);
  }, []);

  const load = useCallback(
    (revision?: number) => {
      getInvoice(id, revision)
        .then(setInv)
        .catch((e) => setErr(e instanceof ApiError && e.status === 404 ? "Invoice not found." : e instanceof Error ? e.message : "Could not load invoice"));
    },
    [id],
  );
  useEffect(() => load(), [load]);

  if (err) return <Alert>{err}</Alert>;
  if (!inv) return <p className="text-stone-500">Loading...</p>;

  const calc = inv.calc as InvoiceResult;
  const lineRow = (label: string, value: string | null) => (
    <div className="grid sm:grid-cols-[9rem_1fr] gap-1 py-1.5">
      <dt className="text-stone-500 text-sm">{label}</dt>
      <dd className="break-words">{value || <span className="text-stone-400">-</span>}</dd>
    </div>
  );
  const tabBtn = (t: "details" | "settlement" | "history", label: string) => (
    <button key={t} onClick={() => setTab(t)} className={`px-3 py-2 text-sm border-b-2 ${tab === t ? "border-stone-900 font-medium" : "border-transparent text-stone-500"}`}>
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <a href="#/invoices" className="text-sm text-stone-600 underline">
        All invoices
      </a>
      {inv.isEarlierVersion && (
        <Alert kind="info">
          This is an earlier version (version {inv.revisionNo}), shown exactly as it was saved.{" "}
          <button className="underline" onClick={() => load()}>
            Back to the current version
          </button>
        </Alert>
      )}
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">
            {inv.invoiceNo}
            {inv.voidedAt && <span className="ml-3 text-sm text-red-700 border border-red-200 rounded px-1.5 py-0.5 align-middle">voided</span>}
          </h1>
          <p className="text-stone-500 text-sm">
            {niceDate(inv.invoiceDate)} · {inv.customerName}
            {inv.revisionNo > 1 && !inv.isEarlierVersion ? ` · version ${inv.revisionNo}` : ""}
          </p>
          {inv.voidedAt && <p className="text-red-700 text-sm mt-1">Voided: {inv.voidReason}</p>}
          {!inv.isEarlierVersion && (
            <WhatsAppLink
              phone={inv.customerMobile}
              text={billMessage(inv, String((inv.header as { business?: { legalName?: string } } | null)?.business?.legalName ?? "")) ?? `Namaste ${inv.customerName},`}
              label="Send bill on WhatsApp"
              compact
            />
          )}
        </div>
        <div className={`flex gap-2 ${pcOnly}`}>
          {can("invoices.print") && (
            <button className={btnSecondary} onClick={() => navigate(`/print/invoice/${inv.id}`)}>
              Print
            </button>
          )}
          {!inv.voidedAt && !inv.isEarlierVersion && inv.rateStatus === "pending" && (
            <>
              {can("payments.create") && (
                <button className={btnSecondary} onClick={() => setReceivingOnSale(true)}>
                  Receive payment on this sale
                </button>
              )}
              {can("invoices.edit") && (
                <button className={btnPrimary} onClick={() => setFixing(true)}>
                  Fix the rate
                </button>
              )}
            </>
          )}
          {!inv.voidedAt && !inv.isEarlierVersion && (
            <>
              {can("invoices.edit") && inv.rateStatus !== "pending" && (
              <button className={btnPrimary} onClick={() => navigate(`/invoices/${inv.id}/edit`)}>
                Edit
              </button>
              )}
              {/* A sale whose rate is not fixed has no amount to credit yet (spec 019c). */}
              {can("invoices.edit") && inv.rateStatus !== "pending" && (
              <button className={btnSecondary} onClick={() => setCrediting(true)}>
                Credit note
              </button>
              )}
              {can("invoices.void") && (
              <button className={btnSecondary} onClick={() => setVoiding(true)}>
                Void
              </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="flex gap-1 border-b border-stone-200">
        {tabBtn("details", "Details")}
        {tabBtn("settlement", "Settlement")}
        {tabBtn("history", "History")}
      </div>

      {!inv.voidedAt && inv.rateStatus === "pending" && (
        <div className="bg-white border border-stone-200 rounded-xl p-4 text-sm flex gap-6 flex-wrap">
          <span>Rate <strong>pending</strong></span>
          <span>Held on this sale <strong>{fm(inv.pendingHeldPaise)}</strong></span>
          <span className="text-stone-600">Amount due is shown once the rate is fixed</span>
        </div>
      )}
      {!inv.voidedAt && inv.rateStatus !== "pending" && (
        <div className="bg-white border border-stone-200 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap text-sm">
          <div className="flex gap-6 flex-wrap">
            <span>Received <strong>{fm(inv.receivedPaise)}</strong></span>
            <span>Balance due <strong>{fm(inv.balanceDuePaise)}</strong></span>
            <span className="text-stone-600">{inv.paymentStatus === "paid" ? "Paid in full" : inv.paymentStatus === "part_paid" ? "Part paid" : "Not paid"}</span>
          </div>
          {!inv.isEarlierVersion && inv.balanceDuePaise > 0 && (
            <div className="flex gap-2 flex-wrap">
              {can("oldgold.create") && inv.customerId && (
                <button className={btnSecondary} onClick={() => setAdjustingOldGold(true)}>Adjust old gold</button>
              )}
              {can("payments.create") && (
                <button className={btnPrimary} onClick={() => setReceiving(true)}>Receive payment</button>
              )}
            </div>
          )}
        </div>
      )}

      {actionNotice && (
        <Alert kind="ok">
          {actionNotice.text}
          {actionNotice.href && <> <a className="underline ml-2" href={actionNotice.href}>{actionNotice.linkLabel ?? "Open"}</a></>}
          {actionNotice.printHref && <> · <a className="underline" href={actionNotice.printHref}>Print receipt</a></>}
        </Alert>
      )}

      {tab === "details" && (
        <div className="flex flex-col gap-4">
          <dl className="bg-white border border-stone-200 rounded-xl px-4 py-2 divide-y divide-stone-100">
            {lineRow("Customer", inv.customerName)}
            {lineRow("Mobile", inv.customerMobile)}
            {lineRow("Address", inv.customerAddress)}
            {lineRow("PAN", inv.customerPan)}
            {lineRow("Sale", inv.taxMode === "intra" ? "Same state (CGST + SGST)" : "Other state (IGST)")}
            {lineRow("Reverse charge", inv.reverseCharge ? "Yes" : "No")}
            {lineRow("Remarks", inv.remarks)}
            {lineRow("Saved", `${when(inv.createdAt)}${inv.updatedAt !== inv.createdAt ? `, last changed ${when(inv.updatedAt)}` : ""}`)}
          </dl>

          <div className="bg-white border border-stone-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-stone-100 text-stone-600 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">#</th>
                  <th className="px-3 py-2 font-medium">Description</th>
                  <th className="px-3 py-2 font-medium">Purity</th>
                  <th className="px-3 py-2 font-medium">HSN</th>
                  <th className="px-3 py-2 font-medium text-right">Gross g</th>
                  <th className="px-3 py-2 font-medium text-right">Net g</th>
                  <th className="px-3 py-2 font-medium text-right">Polish g</th>
                  <th className="px-3 py-2 font-medium text-right">Gold rate / g</th>
                  <th className="px-3 py-2 font-medium text-right">Labour rate / g</th>
                </tr>
              </thead>
              <tbody>
                {inv.lines.map((l) => (
                  <tr key={l.lineNo} className="border-t border-stone-100">
                    <td className="px-3 py-2">{l.lineNo}</td>
                    <td className="px-3 py-2">{l.description || "-"}</td>
                    <td className="px-3 py-2">{l.purity}</td>
                    <td className="px-3 py-2">{l.hsn}</td>
                    <td className="px-3 py-2 text-right">{formatWeightGrams(l.grossWeightMg)}</td>
                    <td className="px-3 py-2 text-right">{formatWeightGrams(l.netWeightMg)}</td>
                    <td className="px-3 py-2 text-right">{formatWeightGrams(l.polishMg)}</td>
                    <td className="px-3 py-2 text-right">{inv.rateStatus === "pending" ? <span className="text-stone-500">Fixed when paid</span> : formatPerGram(l.goldRatePaisePerKg)}</td>
                    <td className="px-3 py-2 text-right">{formatPerGram(l.labourRatePaisePerKg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {inv.lines.some((l) => l.stockUNo || l.bulkItemId) && (
            <section className="bg-white border border-stone-200 rounded-xl px-4 py-3 text-sm" aria-label="Stock on this invoice">
              <h2 className="font-semibold mb-2">Stock on this invoice</h2>
              <ul className="flex flex-col gap-1">
                {inv.lines.filter((l) => l.stockUNo).map((l) => (
                  <li key={`u${l.lineNo}`}>
                    Line {l.lineNo}: U No. <strong>{l.stockUNo}</strong>
                  </li>
                ))}
                {inv.lines.filter((l) => l.bulkItemId).map((l) => (
                  <li key={`b${l.lineNo}`}>
                    Line {l.lineNo}: {l.bulkItemName} <strong>{l.bulkQuantity} {l.bulkUnit}</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {inv.rateStatus === "pending" ? <PendingNote inv={inv} /> : <Breakdown r={calc} descriptions={inv.lines.map((l) => l.description)} />}
        </div>
      )}
      {tab === "settlement" && (
        inv.rateStatus === "pending"
          ? <Alert kind="info">The settlement opens when the rate is fixed.</Alert>
          : <SettlementTab invoice={{ id: inv.id, invoiceNo: inv.invoiceNo, customerId: inv.customerId, balanceDuePaise: inv.balanceDuePaise }} refreshKey={settlementTick} defaultInvoicePurpose={justCreated ? "at_sale" : "against_invoices"} onChanged={() => load()} />
      )}
      {tab === "history" && <History id={inv.id} current={inv.revisionNo} onOpen={(rev) => (setTab("details"), load(rev))} />}

      {crediting && (
        <CreditNoteDialog invoice={inv} onClose={() => setCrediting(false)} />
      )}
      {receiving && (
        <ReceiveDialog
          invoice={{ id: inv.id, invoiceNo: inv.invoiceNo, balanceDuePaise: inv.balanceDuePaise, customerId: inv.customerId }}
          defaultInvoicePurpose={justCreated ? "at_sale" : "against_invoices"}
          onClose={() => setReceiving(false)}
          onSaved={(pid: string, saved?: PaymentResponse) => {
            setReceiving(false);
            load();
            setSettlementTick((n) => n + 1);
            setActionNotice({
              text: saved?.receiptNo ? `Payment ${saved.receiptNo} (${formatMoney(saved.amountPaise)}) added to ${inv.invoiceNo}.` : `Payment added to ${inv.invoiceNo}.`,
              href: `#/payments/${pid}`,
              linkLabel: "View payment",
              printHref: saved?.receiptNo ? `#/print/payment/${pid}` : undefined,
            });
          }}
          onAnotherSaved={(saved: PaymentResponse) => {
            load();
            setSettlementTick((n) => n + 1);
            setActionNotice({
              text: saved.receiptNo ? `Payment ${saved.receiptNo} (${formatMoney(saved.amountPaise)}) added to ${inv.invoiceNo}.` : `Payment added to ${inv.invoiceNo}.`,
              href: `#/payments/${saved.id}`,
              linkLabel: "View payment",
              printHref: saved.receiptNo ? `#/print/payment/${saved.id}` : undefined,
            });
          }}
        />
      )}
      {adjustingOldGold && inv.customerId && (
        <OldGoldAdjustDialog
          invoice={{ id: inv.id, invoiceNo: inv.invoiceNo, customerId: inv.customerId, customerName: inv.customerName, balanceDuePaise: inv.balanceDuePaise }}
          onClose={() => setAdjustingOldGold(false)}
          onSaved={(r: OldGoldResponse) => {
            setAdjustingOldGold(false);
            load();
            setSettlementTick((n) => n + 1);
            setActionNotice({
              text: `Old gold ${r.receiptNo} (${formatMoney(r.finalPaise)}) adjusted against ${inv.invoiceNo}.`,
              href: `#/old-gold/${r.id}`,
              linkLabel: "View OGP receipt",
              printHref: `#/print/old-gold/${r.id}`,
            });
          }}
        />
      )}
      {receivingOnSale && (
        <ReceiveOnSaleDialog
          inv={inv}
          today={today}
          onClose={() => setReceivingOnSale(false)}
        />
      )}
      {fixing && (
        <FixRateDialog
          inv={inv}
          today={today}
          onClose={() => setFixing(false)}
          onDone={() => {
            setFixing(false);
            load();
          }}
        />
      )}
      {voiding && (
        <VoidDialog
          inv={inv}
          onClose={() => setVoiding(false)}
          onDone={(v) => {
            setInv(v);
            setVoiding(false);
          }}
        />
      )}
    </div>
  );
}
