import { useRef, useState, type FormEvent } from "react";
import {
  PURITIES,
  formatMoney,
  formatPerGram,
  formatWeightGrams,
  newId,
  paisePerKgToInput,
  parseRateInput,
  parseWeightGrams,
  type OrderItemView,
  type OrderResponse,
  type Purity,
} from "@jewellery/shared";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { Alert, Field, Modal, btnPrimary, btnSecondary, inputClass } from "../customers/ui";
import { niceDate } from "../rates/api";
import { navigate } from "../router";
import { addOrderItem, lockOrderRates, makeFinalBill, removeOrderItem, updateOrderItem } from "./api";

/** What was typed in the item form, as text. */
type Form = {
  description: string;
  purity: Purity;
  hsn: "7113" | "9988";
  gross: string;
  net: string;
  polish: string;
  labour: string;
  gold: string;
  notes: string;
  needsHallmark: boolean;
  extraWork: string;
};

const blank = (): Form => ({ description: "", purity: "22K916", hsn: "7113", gross: "", net: "", polish: "", labour: "", gold: "", notes: "", needsHallmark: false, extraWork: "" });

const formOf = (i: OrderItemView): Form => ({
  description: i.description,
  purity: i.purity as Purity,
  hsn: i.hsn,
  gross: i.grossWeightMg ? formatWeightGrams(i.grossWeightMg) : "",
  net: formatWeightGrams(i.netWeightMg),
  polish: i.polishBps ? String(i.polishBps / 100) : "",
  labour: i.labourRatePaisePerKg ? paisePerKgToInput(i.labourRatePaisePerKg, "gram") : "",
  gold: i.goldRatePaisePerKg ? paisePerKgToInput(i.goldRatePaisePerKg, "gram") : "",
  notes: i.notes ?? "",
  needsHallmark: i.needsHallmark,
  extraWork: i.extraWork ?? "",
});

type Parsed = { body: Record<string, unknown> | null; errors: Partial<Record<keyof Form, string>> };

/** Turns the typed text into the API body, or says which box is wrong. Blank gross means "same as net"; blank rates mean not fixed. */
export function parseItemForm(f: Form): Parsed {
  const errors: Parsed["errors"] = {};
  if (!f.description.trim()) errors.description = "Describe the item";
  const net = parseWeightGrams(f.net);
  if (!net.ok) errors.net = net.message;
  const gross = f.gross.trim() === "" ? { ok: true as const, mg: 0 } : parseWeightGrams(f.gross);
  if (!gross.ok) errors.gross = gross.message;
  else if (net.ok && gross.mg !== 0 && gross.mg < net.mg) errors.gross = "Gross weight cannot be less than net weight";
  const polishText = f.polish.trim() === "" ? "0" : f.polish.trim().replace(/%/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(polishText) || Number(polishText) > 100) errors.polish = "Polish must be 0% to 100% (up to 2 decimals)";
  const labourBlank = f.labour.trim() === "" || /^[₹\s,.0]*$/.test(f.labour);
  const labour = labourBlank ? { ok: true as const, paisePerKg: 0 } : parseRateInput(f.labour, "gram");
  if (!labour.ok) errors.labour = labour.message;
  const gold = f.gold.trim() === "" ? { ok: true as const, paisePerKg: null } : parseRateInput(f.gold, "gram");
  if (!gold.ok) errors.gold = gold.message;
  if (Object.keys(errors).length) return { body: null, errors };
  return {
    errors,
    body: {
      description: f.description.trim(),
      purity: f.purity,
      hsn: f.hsn,
      grossWeightMg: (gross as { mg: number }).mg,
      netWeightMg: (net as { mg: number }).mg,
      polishBps: Math.round(Number(polishText) * 100),
      labourRatePaisePerKg: (labour as { paisePerKg: number }).paisePerKg,
      goldRatePaisePerKg: (gold as { paisePerKg: number | null }).paisePerKg,
      notes: f.notes.trim() || null,
      needsHallmark: f.needsHallmark,
      extraWork: f.extraWork.trim() || null,
    },
  };
}

function ItemDialog({ title, initial, onClose, onSave }: { title: string; initial: Form; onClose: () => void; onSave: (body: Record<string, unknown>) => Promise<void> }) {
  const [f, setF] = useState<Form>(initial);
  const [errors, setErrors] = useState<Parsed["errors"]>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const p = parseItemForm(f);
    setErrors(p.errors);
    if (!p.body) return;
    setBusy(true);
    try {
      await onSave(p.body);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the item");
      setBusy(false);
    }
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
        <Field label="Item *" error={errors.description}>
          <input className={inputClass} value={f.description} onChange={(e) => set("description", e.target.value)} maxLength={200} placeholder="e.g. Gold ring with stone" autoFocus />
        </Field>
        <div className="grid gap-3 grid-cols-2">
          <Field label="Purity">
            <select className={inputClass} value={f.purity} onChange={(e) => set("purity", e.target.value as Purity)}>
              {PURITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </Field>
          <Field label="HSN">
            <select className={inputClass} value={f.hsn} onChange={(e) => set("hsn", e.target.value as Form["hsn"])}>
              <option value="7113">7113 jewellery (3% GST)</option>
              <option value="9988">9988 job work (5% GST)</option>
            </select>
          </Field>
          <Field label="Net weight (g) *" error={errors.net}>
            <input className={inputClass} value={f.net} onChange={(e) => set("net", e.target.value)} inputMode="decimal" placeholder="5.000" />
          </Field>
          <Field label="Gross weight (g)" error={errors.gross} hint="Blank means same as net">
            <input className={inputClass} value={f.gross} onChange={(e) => set("gross", e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Polish / wastage %" error={errors.polish}>
            <input className={inputClass} value={f.polish} onChange={(e) => set("polish", e.target.value)} inputMode="decimal" placeholder="0" />
          </Field>
          <Field label="Labour per gram (₹)" error={errors.labour}>
            <input className={inputClass} value={f.labour} onChange={(e) => set("labour", e.target.value)} inputMode="decimal" placeholder="0" />
          </Field>
        </div>
        <Field label="Gold rate per gram (₹)" error={errors.gold} hint="Type it when the rate is fixed with the customer. Blank means the rate is not fixed yet.">
          <input className={inputClass} value={f.gold} onChange={(e) => set("gold", e.target.value)} inputMode="decimal" placeholder="Not fixed" />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.needsHallmark} onChange={(e) => set("needsHallmark", e.target.checked)} /> This item needs hallmarking
        </label>
        <Field label="Extra work to be done (optional)">
          <input className={inputClass} value={f.extraWork} onChange={(e) => set("extraWork", e.target.value)} maxLength={200} placeholder="e.g. Set the stone, engrave a name" />
        </Field>
        <Field label="Notes (optional)">
          <input className={inputClass} value={f.notes} onChange={(e) => set("notes", e.target.value)} maxLength={300} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2 justify-end">
          <button type="button" className={btnSecondary} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={btnPrimary} disabled={busy}>
            {busy ? "Saving..." : "Save item"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const flagBtn = (on: boolean) => `px-2.5 py-1 rounded-lg border text-sm ${on ? "bg-green-50 border-green-300 text-green-900" : "bg-white border-stone-300 text-stone-700"}`;

/** Spec 016b: the items of an order with their ready, hallmark and extra-work flags, the rate lock and the one-click final bill. */
export default function OrderItems({ order, onChange }: { order: OrderResponse; onChange: (o: OrderResponse, notice?: string) => void }) {
  const { can } = useAuth();
  const edit = order.status === "open" && can("advances.create");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<OrderItemView | null>(null);
  const [removing, setRemoving] = useState<OrderItemView | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One id per bill, so pressing the button twice makes one bill (the server returns the first one).
  const billId = useRef(newId());
  // One id per item being added, kept while the dialog is open, so a retry after a lost answer adds the item once.
  const addId = useRef(newId());

  const guard = async (work: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const flag = (i: OrderItemView, body: Record<string, unknown>) => guard(async () => onChange(await updateOrderItem(order.id, i.id, body)));

  const lockRates = () =>
    guard(async () => {
      const r = await lockOrderRates(order.id);
      const skipped = r.skipped.length ? ` ${r.skipped.length} item${r.skipped.length > 1 ? "s" : ""} not fixed: ${r.skipped.map((s) => `${s.description} (${s.reason})`).join("; ")}` : "";
      onChange(r.order, r.locked > 0 ? `Rate fixed on ${r.locked} item${r.locked > 1 ? "s" : ""} from today's saved rates.${skipped}` : `No rate was fixed.${skipped}`);
    });

  const finalBill = () =>
    guard(async () => {
      try {
        const r = await makeFinalBill(order.id, billId.current);
        onChange(r.order);
        navigate(`/invoices/${r.invoice.id}`);
      } catch (e) {
        if (e instanceof ApiError && e.body.error === "already_billed") {
          const id = (e.body as unknown as { invoiceId?: string | null }).invoiceId;
          if (id) return navigate(`/invoices/${id}`);
        }
        throw e;
      }
    });

  const live = order.items;
  const readyCount = live.filter((i) => i.ready).length;
  const unbilledWeight = live.filter((i) => !i.billed).reduce((s, i) => s + i.netWeightMg, 0);
  return (
    <section className="flex flex-col gap-3" aria-label="Order items">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="font-semibold">
          Items {live.length > 0 && <span className="font-normal text-stone-600 text-sm">· {readyCount} of {live.length} ready · {formatWeightGrams(unbilledWeight)} g to bill</span>}
        </h2>
        {edit && (
          <div className="flex gap-2 flex-wrap">
            <button className={btnSecondary} onClick={() => setAdding(true)}>
              Add item
            </button>
            {live.some((i) => !i.billed && i.goldRatePaisePerKg === null) && (
              <button className={btnSecondary} onClick={() => void lockRates()} disabled={busy}>
                Fix rate from today's rates
              </button>
            )}
          </div>
        )}
      </div>
      {error && <Alert>{error}</Alert>}
      {live.length === 0 ? (
        <p className="text-sm text-stone-600">No items yet. Add what the customer has ordered, with its weight, so you can see what is ready.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {live.map((i) => (
            <li key={i.id} className="bg-white border border-stone-200 rounded-xl p-3 flex flex-col gap-2" aria-label={`Item ${i.lineNo}`}>
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div>
                  <div className="font-medium">
                    {i.lineNo}. {i.description} {i.billed && <span className="text-xs font-normal border border-stone-300 rounded px-1.5 py-0.5 ml-1">billed</span>}
                  </div>
                  <div className="text-sm text-stone-600">
                    {i.purity} · net {formatWeightGrams(i.netWeightMg)} g{i.grossWeightMg ? ` · gross ${formatWeightGrams(i.grossWeightMg)} g` : ""}
                    {i.polishBps ? ` · polish ${i.polishBps / 100}%` : ""}
                    {i.labourRatePaisePerKg ? ` · labour ${formatPerGram(i.labourRatePaisePerKg)} per g` : ""}
                  </div>
                  {i.notes && <div className="text-sm text-stone-600">{i.notes}</div>}
                </div>
                <div className="text-right text-sm">
                  {i.figures && i.goldRatePaisePerKg ? (
                    <>
                      <div className="font-semibold">{formatMoney(i.figures.payablePaise)}</div>
                      <div className="text-stone-600">
                        {formatMoney(i.figures.amountPaise)} + GST {formatMoney(i.figures.gstPaise)}
                      </div>
                      <div className="text-stone-500">
                        Gold {formatPerGram(i.goldRatePaisePerKg)} per g{i.rateFixedOn ? `, fixed ${niceDate(i.rateFixedOn)}` : ""}
                      </div>
                    </>
                  ) : (
                    <div className="text-stone-600">{formatWeightGrams(i.netWeightMg)} g · rate not fixed</div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {edit && !i.billed ? (
                  <>
                    <button className={flagBtn(i.ready)} onClick={() => void flag(i, { ready: !i.ready })} disabled={busy} aria-pressed={i.ready}>
                      {i.ready ? `Ready${i.readyAt ? ` (${niceDate(i.readyAt.slice(0, 10))})` : ""}` : "Mark ready"}
                    </button>
                    {i.needsHallmark && (
                      <button className={flagBtn(i.hallmarkDone)} onClick={() => void flag(i, { hallmarkDone: !i.hallmarkDone })} disabled={busy} aria-pressed={i.hallmarkDone}>
                        {i.hallmarkDone ? "Hallmark done" : "Hallmark pending"}
                      </button>
                    )}
                    {i.extraWork && (
                      <button className={flagBtn(i.extraWorkDone)} onClick={() => void flag(i, { extraWorkDone: !i.extraWorkDone })} disabled={busy} aria-pressed={i.extraWorkDone}>
                        {i.extraWorkDone ? "Extra work done" : `Extra work: ${i.extraWork}`}
                      </button>
                    )}
                    <span className="flex-1" />
                    <button className="text-sm underline text-stone-600" onClick={() => setEditing(i)}>
                      Edit
                    </button>
                    <button className="text-sm underline text-red-700" onClick={() => (setRemoving(i), setReason(""))} aria-label={`Remove item ${i.lineNo}`}>
                      Remove
                    </button>
                  </>
                ) : (
                  <span className="text-sm text-stone-600">
                    {i.ready ? "Ready" : "Not ready"}
                    {i.needsHallmark ? ` · hallmark ${i.hallmarkDone ? "done" : "pending"}` : ""}
                    {i.extraWork ? ` · extra work ${i.extraWorkDone ? "done" : `pending (${i.extraWork})`}` : ""}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {order.removedItemCount > 0 && <p className="text-xs text-stone-500">{order.removedItemCount} removed item{order.removedItemCount > 1 ? "s are" : " is"} kept in the history.</p>}

      {live.length > 0 && (
        <div className="bg-stone-50 border border-stone-200 rounded-xl px-4 py-3 flex flex-col gap-2">
          {order.billTotalPaise !== null && (
            <div className="flex justify-between text-sm">
              <span>Final bill total (all items not yet billed, with GST)</span>
              <strong>{formatMoney(order.billTotalPaise)}</strong>
            </div>
          )}
          {order.invoices.length > 0 && (
            <p className="text-sm">
              Bills from this order:{" "}
              {order.invoices.map((inv, n) => (
                <span key={inv.id}>
                  {n > 0 && ", "}
                  <a className="underline" href={`#/invoices/${inv.id}`}>
                    {inv.invoiceNo}
                  </a>{" "}
                  ({formatMoney(inv.payablePaise)}
                  {inv.voided ? ", void" : ""})
                </span>
              ))}
            </p>
          )}
          {edit && can("invoices.create") && (
            <div className="flex flex-wrap items-center gap-3">
              <button className={btnPrimary} onClick={() => void finalBill()} disabled={!order.canMakeBill || busy} title={order.billBlockedReason ?? undefined}>
                Make final bill
              </button>
              <span className="text-sm text-stone-600">{order.canMakeBill ? "Opens the bill, where you can still change anything and apply the advances." : order.billBlockedReason}</span>
            </div>
          )}
        </div>
      )}

      {adding && (
        <ItemDialog
          title="Add item"
          initial={blank()}
          onClose={() => setAdding(false)}
          onSave={async (body) => {
            onChange(await addOrderItem(order.id, { ...body, id: addId.current }));
            addId.current = newId();
            setAdding(false);
          }}
        />
      )}
      {editing && (
        <ItemDialog
          title={`Edit item ${editing.lineNo}`}
          initial={formOf(editing)}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            onChange(await updateOrderItem(order.id, editing.id, body));
            setEditing(null);
          }}
        />
      )}
      {removing && (
        <Modal title={`Remove item ${removing.lineNo}?`} onClose={() => setRemoving(null)}>
          <p className="text-sm text-stone-600">
            {removing.description} will no longer be on this order. It stays in the order's history.
          </p>
          <Field label="Reason (optional)">
            <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
          </Field>
          <div className="flex gap-2 justify-end">
            <button className={btnSecondary} onClick={() => setRemoving(null)}>
              Keep it
            </button>
            <button
              className={btnPrimary}
              onClick={() =>
                void guard(async () => {
                  onChange(await removeOrderItem(order.id, removing.id, reason.trim() || undefined));
                  setRemoving(null);
                })
              }
            >
              Remove item
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
