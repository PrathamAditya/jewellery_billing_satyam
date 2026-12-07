import { useState } from "react";
import { formatMoney, indiaDate, newId, parseRupeesToPaise, type PaymentResponse } from "@jewellery/shared";
import { ApiError } from "../api";
import { Alert, Field, Modal, btnPrimary, btnSecondary, inputClass } from "../customers/ui";
import { createRefund } from "./api";

const MODES = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
] as const;

/**
 * Refund money to the customer from one payment (feedback 5 Dec 2026). Only the part of the payment that is not used on a
 * bill can be refunded. Saving gives the refund its own number and a printable voucher.
 */
export default function RefundDialog({ payment, onClose, onDone }: { payment: PaymentResponse; onClose: () => void; onDone: (updated: PaymentResponse) => void }) {
  const [amount, setAmount] = useState((payment.remainingPaise / 100).toString());
  const [mode, setMode] = useState<(typeof MODES)[number]["value"]>("cash");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState(indiaDate());
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [id] = useState(() => newId());

  async function save() {
    setError(null);
    const parsed = parseRupeesToPaise(amount, "refund amount");
    if (!parsed.ok) return setError(parsed.message);
    if (parsed.value > payment.remainingPaise) return setError(`Only ${formatMoney(payment.remainingPaise)} of this payment is not used on a bill`);
    setBusy(true);
    try {
      onDone(await createRefund(payment.id, { id, amountPaise: parsed.value, mode, reference: reference.trim() || undefined, date, remarks: remarks.trim() || undefined }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save the refund");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Refund from ${payment.receiptNo ?? "this payment"}`} onClose={onClose}>
      <p className="text-sm text-stone-600">
        Money not used on a bill: <strong>{formatMoney(payment.remainingPaise)}</strong>. To give back money for goods that were returned, make a credit note on the bill instead.
      </p>
      <Field label="Refund amount (₹) *"><input className={inputClass} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" aria-label="Refund amount" autoFocus /></Field>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Paid back by *">
          <select className={inputClass} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} aria-label="Refund mode">
            {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </Field>
        <Field label="Date *"><input className={inputClass} type="date" value={date} max={indiaDate()} onChange={(e) => setDate(e.target.value)} aria-label="Refund date" /></Field>
      </div>
      <Field label="Reference (UPI id, cheque no.)"><input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} aria-label="Refund reference" /></Field>
      <Field label="Remarks"><input className={inputClass} value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={300} aria-label="Refund remarks" /></Field>
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2 justify-end">
        <button className={btnSecondary} onClick={onClose}>Cancel</button>
        <button className={btnPrimary} disabled={busy} onClick={() => void save()}>{busy ? "Saving..." : "Refund"}</button>
      </div>
    </Modal>
  );
}
