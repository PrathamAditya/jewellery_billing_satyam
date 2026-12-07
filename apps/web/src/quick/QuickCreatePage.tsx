import { useEffect, useState, type ReactNode } from "react";
import { formatMoney, type InvoiceSummary, type PaymentSummary } from "@jewellery/shared";
import { useAuth } from "../auth";
import { navigate } from "../router";
import { inputClass } from "../customers/ui";
import { useDebounced } from "../customers/useDebounced";
import { searchInvoices } from "../invoice/api";
import { listPayments } from "../payments/api";
import { setOpenOnLoad } from "./openOnLoad";

/**
 * One page to start any document (Satyam, 5 Dec 2026): invoice, payment or advance, old gold receipt, credit note and refund.
 * An invoice, a payment and an old gold receipt open their own screens. A credit note needs a bill and a refund needs a
 * payment, so those two ask which one first and then open the right dialog on that bill or payment.
 */
function Card({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <section className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col gap-2">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-sm text-stone-600">{text}</p>
      {children}
    </section>
  );
}

const go = "px-4 py-2 rounded-lg bg-stone-900 text-white font-medium self-start";

function InvoicePicker({ onPick }: { onPick: (i: InvoiceSummary) => void }) {
  const [q, setQ] = useState("");
  const query = useDebounced(q, 250);
  const [items, setItems] = useState<InvoiceSummary[]>([]);
  useEffect(() => {
    if (query.trim().length < 2) return setItems([]);
    let alive = true;
    searchInvoices(query).then((r) => alive && setItems(r.items.filter((i) => !i.voidedAt && i.rateStatus !== "pending").slice(0, 8))).catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, [query]);
  return (
    <div className="flex flex-col gap-1">
      <input className={inputClass} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Invoice number or customer name" aria-label="Find the invoice" />
      {items.map((i) => (
        <button key={i.id} className="text-left text-sm border border-stone-200 rounded-lg px-3 py-2 hover:bg-stone-50" onClick={() => onPick(i)}>
          <strong>{i.invoiceNo}</strong> · {i.customerName} · {formatMoney(i.payablePaise)}
        </button>
      ))}
    </div>
  );
}

function PaymentPicker({ onPick }: { onPick: (p: PaymentSummary) => void }) {
  const [q, setQ] = useState("");
  const query = useDebounced(q, 250);
  const [items, setItems] = useState<PaymentSummary[]>([]);
  useEffect(() => {
    if (query.trim().length < 2) return setItems([]);
    let alive = true;
    listPayments(query).then((r) => alive && setItems(r.items.filter((p) => !p.voided && p.remainingPaise > 0).slice(0, 8))).catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, [query]);
  return (
    <div className="flex flex-col gap-1">
      <input className={inputClass} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Receipt number or customer name" aria-label="Find the payment" />
      {items.map((p) => (
        <button key={p.id} className="text-left text-sm border border-stone-200 rounded-lg px-3 py-2 hover:bg-stone-50" onClick={() => onPick(p)}>
          <strong>{p.receiptNo ?? "Payment"}</strong> · {p.payerName} · {formatMoney(p.remainingPaise)} can be refunded
        </button>
      ))}
      {query.trim().length >= 2 && items.length === 0 && <p className="text-xs text-stone-500">No payment with money left to refund matches.</p>}
    </div>
  );
}

export default function QuickCreatePage() {
  const { can } = useAuth();
  return (
    <div className="flex flex-col gap-5 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold">Create a document</h1>
        <p className="text-sm text-stone-600">Start any bill or receipt from here.</p>
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        {can("invoices.create") && (
          <Card title="Invoice" text="A new tax invoice with items, old gold and payment.">
            <button className={go} onClick={() => navigate("/invoices/new")}>New invoice</button>
          </Card>
        )}
        {can("payments.create") && (
          <Card title="Payment or advance" text="Money received from a customer, as an advance or against a bill.">
            <button className={go} onClick={() => { setOpenOnLoad("payment"); navigate("/payments"); }}>Receive payment</button>
          </Card>
        )}
        {can("oldgold.create") && (
          <Card title="Old gold receipt" text="Old gold bought from a customer.">
            <button className={go} onClick={() => navigate("/old-gold/new")}>New old gold receipt</button>
          </Card>
        )}
        {can("invoices.edit") && (
          <Card title="Credit note" text="Reduce a bill for returned or changed goods. Choose the invoice.">
            <InvoicePicker onPick={(i) => { setOpenOnLoad("creditnote"); navigate(`/invoices/${i.id}`); }} />
          </Card>
        )}
        {can("payments.refund") && (
          <Card title="Refund" text="Give back money held from a payment. Choose the payment.">
            <PaymentPicker onPick={(p) => { setOpenOnLoad("refund"); navigate(`/payments/${p.id}`); }} />
          </Card>
        )}
      </div>
    </div>
  );
}
