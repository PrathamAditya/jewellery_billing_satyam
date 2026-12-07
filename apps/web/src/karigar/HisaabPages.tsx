import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { formatWeightGrams, indiaDate, newId, signedGrams, type HisaabDetail, type HisaabListResponse, type HisaabResult } from "@jewellery/shared";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { Alert, Field, Modal, btnPrimary, btnSecondary, inputClass, pcOnly } from "../customers/ui";
import { niceDate } from "../rates/api";
import { navigate } from "../router";
import { accountWords, blankRow, getHisaab, listHisaab, parseSheet, saveHisaab, tagOf, updateHisaab, voidHisaab, type HisaabFormState, type HisaabRow } from "./hisaab";

/**
 * Karigar account sheet ("hisaab"): list of saved sheets, the new-sheet form with live A to I, and the sheet page.
 * Letters follow Satyam's message: A given, B received, C still with the karigar, D goli wastage, E, F, G, H previous
 * account, I the answer. Positive I: the karigar owes the shop metal. Negative I: the shop owes the karigar.
 */

const grams = (mg: number) => `${formatWeightGrams(Math.abs(mg))} g`;
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

const TONE: Record<"owes" | "owed" | "clear", string> = {
  owes: "text-green-800 bg-green-50 border-green-300",
  owed: "text-red-800 bg-red-50 border-red-300",
  clear: "text-stone-800 bg-stone-100 border-stone-300",
};
const iText = (mg: number) => (mg > 0 ? "text-green-800" : mg < 0 ? "text-red-700" : "text-stone-700");

function Tabs({ karigarId, active }: { karigarId: string; active: "overview" | "hisaab" }) {
  const cls = (on: boolean) => `px-3 py-2 text-sm border-b-2 ${on ? "border-stone-900 font-medium" : "border-transparent text-stone-500"}`;
  return (
    <nav className="flex gap-1 border-b border-stone-200" aria-label="Karigar sections">
      <a href={`#/karigar/${karigarId}`} className={cls(active === "overview")}>
        Jobs and balance
      </a>
      <a href={`#/karigar/${karigarId}/hisaab`} className={cls(active === "hisaab")}>
        Hisaab
      </a>
    </nav>
  );
}

// ---- the A to I table, shared by the form, the sheet page and the list ----

type Tags = { given: string[]; received: string[]; box: string[]; goli: string[]; extra: string[] };
const join = (tags: string[]) => (tags.length ? tags.join(" + ") : "0");

function ResultTable({ r, tags, pctBps, handF }: { r: HisaabResult; tags: Tags; pctBps: number; handF: boolean }) {
  const pct = `${pctBps / 100}%`;
  const rows: { k: string; what: string; how: ReactNode; value: number; signed?: boolean }[] = [
    { k: "A", what: "Total given", how: join(tags.given), value: r.A },
    { k: "B", what: "Total received", how: join(tags.received), value: r.B },
    { k: "C", what: "Still with the karigar", how: join(tags.box), value: r.C },
    { k: "D", what: "Goli wastage", how: join(tags.goli), value: r.D },
    { k: "E", what: "B less the weight kept apart", how: `B − ${grams(r.S)} kept apart`, value: r.E, signed: true },
    { k: "F", what: handF ? "Typed by hand" : `${pct} of E`, how: handF ? "F typed in the box" : `${pct} of E`, value: r.F, signed: true },
    ...(r.X > 0 || tags.extra.length ? [{ k: "−", what: "Other deductions", how: join(tags.extra), value: r.X } as const] : []),
    { k: "G", what: "A − B − C − D − F" + (tags.extra.length ? " − other deductions" : ""), how: "", value: r.G, signed: true },
    { k: "H", what: "Previous account", how: "", value: r.H, signed: true },
    { k: "I", what: "G + H", how: "", value: r.I, signed: true },
  ];
  return (
    <div className="overflow-x-auto bg-white border border-stone-200 rounded-xl">
      <table className="w-full text-sm" aria-label="Hisaab result">
        <tbody>
          {rows.map((x) => (
            <tr key={x.k + x.what} className={`border-t border-stone-100 first:border-t-0 ${x.k === "I" ? "font-semibold" : ""}`}>
              <th scope="row" className="px-3 py-2 text-left w-10">{x.k}</th>
              <td className="px-3 py-2">{x.what}</td>
              <td className="px-3 py-2 text-stone-600 hidden sm:table-cell">{x.how}</td>
              <td className={`px-3 py-2 text-right tabular-nums whitespace-nowrap ${x.k === "I" ? iText(x.value) : ""}`} data-testid={`hisaab-${x.k}`}>
                {x.signed ? `${signedGrams(x.value)} g` : grams(x.value)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function IBox({ iMg }: { iMg: number }) {
  const w = accountWords(iMg);
  return (
    <div role="status" className={`border rounded-xl px-4 py-3 text-lg font-semibold ${TONE[w.tone]}`} data-testid="hisaab-I-box" data-tone={w.tone}>
      I = {signedGrams(iMg)} g. {w.text}
      {iMg !== 0 ? ` ${grams(iMg)}.` : "."}
    </div>
  );
}

const tagsOfDetail = (d: Pick<HisaabDetail, "given" | "received" | "box" | "goli" | "extra">): Tags => ({
  given: d.given.map((g, i) => tagOf.given(i, g.separate)),
  received: d.received.map((_, i) => tagOf.received(i)),
  box: d.box.map((_, i) => tagOf.box(i)),
  goli: d.goli.map((_, i) => tagOf.goli(i)),
  extra: d.extra.map((_, i) => tagOf.extra(i)),
});

// ---- list ----

export function HisaabListPage({ karigarId }: { karigarId: string }) {
  const { can } = useAuth();
  const [data, setData] = useState<HisaabListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listHisaab(karigarId).then(setData).catch((e) => setError(errorText(e, "Could not load the sheets.")));
  }, [karigarId]);
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <p className="text-stone-500">Loading...</p>;
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <a href="#/karigar" className="text-sm underline text-stone-600">
            Karigars
          </a>
          <h1 className="text-2xl font-semibold">{data.karigar.name}</h1>
        </div>
        {can("karigar.edit") && (
          <button className={`${btnPrimary} ${pcOnly}`} onClick={() => navigate(`/karigar/${karigarId}/hisaab/new`)}>
            New hisaab
          </button>
        )}
      </div>
      <Tabs karigarId={karigarId} active="hisaab" />
      {data.items.length > 0 && (
        <div role="status" className={`border rounded-xl px-4 py-3 ${TONE[accountWords(data.previousMg).tone]}`}>
          Account now: <strong className="tabular-nums">{signedGrams(data.previousMg)} g</strong>. {accountWords(data.previousMg).text}
          {data.previousMg !== 0 ? ` ${grams(data.previousMg)}.` : "."}
        </div>
      )}
      {data.items.length === 0 ? (
        <p className="text-stone-500">No sheets yet. A hisaab works out what the karigar holds from the metal given, received and left in the boxes.</p>
      ) : (
        <div className="overflow-x-auto bg-white border border-stone-200 rounded-xl">
          <table className="w-full text-sm">
            <thead className="text-left text-stone-600">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2 text-right">A given</th>
                <th className="px-3 py-2 text-right">B received</th>
                <th className="px-3 py-2 text-right">C with karigar</th>
                <th className="px-3 py-2 text-right">D goli</th>
                <th className="px-3 py-2 text-right">G</th>
                <th className="px-3 py-2 text-right">H previous</th>
                <th className="px-3 py-2 text-right">I</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id} className={`border-t border-stone-100 ${i.voidedAt ? "text-stone-400 line-through" : ""}`}>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <a href={`#/karigar/${karigarId}/hisaab/${i.id}`} className="underline">
                      {niceDate(i.sheetDate)}
                    </a>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{grams(i.result.A)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{grams(i.result.B)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{grams(i.result.C)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{grams(i.result.D)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{signedGrams(i.result.G)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{signedGrams(i.result.H)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums font-semibold ${i.voidedAt ? "" : iText(i.result.I)}`}>{signedGrams(i.result.I)} g</td>
                  <td className="px-3 py-2 text-xs">{i.voidedAt ? "Voided" : i.revisionNo > 1 ? `Version ${i.revisionNo}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---- the form ----

let rowKey = 0;
const nextKey = () => ++rowKey;

function stateFrom(d: HisaabDetail | null, previousMg: number): HisaabFormState {
  const row = (label: string, mg: number, separate = false): HisaabRow => ({ key: nextKey(), label, weight: formatWeightGrams(mg), separate });
  if (!d) {
    return { given: [blankRow(nextKey()), blankRow(nextKey())], received: [blankRow(nextKey())], box: [blankRow(nextKey())], goli: [blankRow(nextKey())], extra: [], pct: "1", fOverride: "", previous: previousMg === 0 ? "" : signedText(previousMg) };
  }
  return {
    given: d.given.map((e) => row(e.label, e.weightMg, e.separate)),
    received: d.received.map((e) => row(e.label, e.weightMg)),
    box: d.box.map((e) => row(e.label, e.weightMg)),
    goli: d.goli.map((e) => row(e.label, e.weightMg)),
    extra: d.extra.map((e) => row(e.label, e.weightMg)),
    pct: String(d.pctBps / 100),
    fOverride: d.fOverrideMg === null ? "" : signedText(d.fOverrideMg),
    previous: d.previousMg === 0 ? "" : signedText(d.previousMg),
  };
}
const signedText = (mg: number) => `${mg < 0 ? "-" : ""}${formatWeightGrams(Math.abs(mg))}`;

type ListKind = "given" | "received" | "box" | "goli" | "extra";

function EntryList({ title, hint, kind, state, setState, tagFor, errors, withSeparate, nameLabel }: {
  title: string; hint: string; kind: ListKind; state: HisaabFormState; setState: (s: HisaabFormState) => void;
  tagFor: (i: number, r: HisaabRow) => string; errors: Record<string, string>; withSeparate?: boolean; nameLabel?: string;
}) {
  const rows = state[kind];
  const set = (next: HisaabRow[]) => setState({ ...state, [kind]: next });
  return (
    <fieldset className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col gap-3">
      <legend className="px-1 font-semibold">{title}</legend>
      <p className="text-sm text-stone-600 -mt-2">{hint}</p>
      {rows.length === 0 && <p className="text-sm text-stone-500">None added.</p>}
      {rows.map((r, i) => {
        const tag = tagFor(i, r);
        const err = errors[`${kind}.${i}`];
        return (
          <div key={r.key} className="flex flex-wrap items-end gap-2" data-row={`${kind}-${i + 1}`}>
            <span className={`inline-flex items-center justify-center min-w-9 h-9 px-2 rounded-lg text-sm font-semibold ${r.separate ? "bg-amber-100 text-amber-900" : "bg-stone-200 text-stone-800"}`} aria-label={`Entry ${tag}`}>
              {tag}
            </span>
            <label className="flex flex-col gap-1 text-xs font-medium text-stone-600 w-36">
              <span>Weight (g)</span>
              <input className={inputClass} inputMode="decimal" value={r.weight} placeholder="0.000" aria-label={`${title} ${tag} weight`} onChange={(e) => set(rows.map((x) => (x.key === r.key ? { ...x, weight: e.target.value } : x)))} />
            </label>
            {nameLabel && (
              <label className="flex flex-col gap-1 text-xs font-medium text-stone-600 w-44">
                <span>{nameLabel}</span>
                <input className={inputClass} value={r.label} maxLength={40} aria-label={`${title} ${tag} name`} onChange={(e) => set(rows.map((x) => (x.key === r.key ? { ...x, label: e.target.value } : x)))} />
              </label>
            )}
            {withSeparate && (
              <label className="flex items-center gap-2 text-sm pb-2">
                <input type="checkbox" checked={r.separate} aria-label={`Keep ${tag} apart`} onChange={(e) => set(rows.map((x) => (x.key === r.key ? { ...x, separate: e.target.checked } : x)))} />
                Keep apart
              </label>
            )}
            <button type="button" className="px-3 py-2 text-sm rounded-lg border border-red-300 text-red-700 bg-white hover:bg-red-50" aria-label={`Remove ${title} ${tag}`} onClick={() => set(rows.filter((x) => x.key !== r.key))}>
              Remove
            </button>
            {err && <span role="alert" className="text-xs text-red-700 basis-full">{err}</span>}
          </div>
        );
      })}
      <div>
        <button type="button" className={btnSecondary} disabled={rows.length >= 50} onClick={() => set([...rows, blankRow(nextKey())])}>
          Add {title.toLowerCase()}
        </button>
      </div>
    </fieldset>
  );
}

function HisaabForm({ karigarId, karigarName, initial, previousMg }: { karigarId: string; karigarName: string; initial: HisaabDetail | null; previousMg: number }) {
  const editing = initial !== null;
  const [state, setState] = useState<HisaabFormState>(() => stateFrom(initial, previousMg));
  const [date, setDate] = useState(initial?.sheetDate ?? indiaDate());
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [reason, setReason] = useState("");
  const [handF, setHandF] = useState(initial?.fOverrideMg != null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clientId = useRef(newId());

  const parsed = useMemo(() => parseSheet(handF ? state : { ...state, fOverride: "" }), [state, handF]);
  const result = parsed.outcome?.ok ? parsed.outcome.result : null;
  const tags: Tags = {
    given: parsed.lists.given.map((g, i) => tagOf.given(i, g.separate)),
    received: parsed.lists.received.map((_, i) => tagOf.received(i)),
    box: parsed.lists.box.map((_, i) => tagOf.box(i)),
    goli: parsed.lists.goli.map((_, i) => tagOf.goli(i)),
    extra: parsed.lists.extra.map((_, i) => tagOf.extra(i)),
  };

  async function save() {
    setError(null);
    if (!result || parsed.pctBps === null || parsed.previousMg === null) return setError(parsed.outcome && !parsed.outcome.ok ? parsed.outcome.message : "Fix the weights marked in red first.");
    if (editing && reason.trim().length < 3) return setError("Say why you are changing this sheet (at least 3 characters).");
    const body = {
      sheetDate: date,
      pctBps: parsed.pctBps,
      fOverrideMg: handF ? parsed.fOverrideMg : null,
      previousMg: parsed.previousMg,
      notes: notes.trim() || null,
      ...parsed.lists,
      totals: { A: result.A, B: result.B, C: result.C, D: result.D, E: result.E, F: result.F, G: result.G, H: result.H, I: result.I },
    };
    setBusy(true);
    try {
      const saved = editing ? await updateHisaab(initial.id, { ...body, expectedRevision: initial.revisionNo, reason: reason.trim() }) : await saveHisaab(karigarId, { ...body, id: clientId.current });
      navigate(`/karigar/${karigarId}/hisaab/${saved.id}`);
    } catch (e) {
      const issues = e instanceof ApiError ? (e.body as { issues?: { field: string; message: string }[] }).issues : undefined;
      setError(issues?.length ? issues.map((i) => i.message).join(" ") : errorText(e, "Could not save the sheet."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <div>
        <a href={`#/karigar/${karigarId}/hisaab`} className="text-sm underline text-stone-600">
          {karigarName}: hisaab
        </a>
        <h1 className="text-2xl font-semibold">{editing ? "Change hisaab" : "New hisaab"}</h1>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Date">
          <input className={inputClass} type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Hisaab date" />
        </Field>
        <Field label="Previous account H (g, minus if the shop owed the karigar)" error={parsed.errors.previous} hint={initial ? undefined : "Filled from this karigar's last sheet. You can change it."}>
          <input className={inputClass} inputMode="decimal" value={state.previous} onChange={(e) => setState({ ...state, previous: e.target.value })} aria-label="Previous account" placeholder="0.000" />
        </Field>
        <Field label="Percent for F" error={parsed.errors.pct} hint="F is this much of E">
          <input className={inputClass} inputMode="decimal" value={state.pct} onChange={(e) => setState({ ...state, pct: e.target.value })} aria-label="Percent for F" />
        </Field>
      </div>

      <EntryList title="Given" hint="Metal given to the karigar, in grams. Tick Keep apart on an entry to take it out of the calculation of E (it becomes a capital letter)." kind="given" state={state} setState={setState} tagFor={(i, r) => tagOf.given(i, r.separate)} errors={parsed.errors} withSeparate />
      <EntryList title="Received" hint="Metal and work received back from the karigar, in grams." kind="received" state={state} setState={setState} tagFor={(i) => tagOf.received(i)} errors={parsed.errors} />
      <EntryList title="Box" hint="Weight still lying with the karigar, one entry for each box, in grams." kind="box" state={state} setState={setState} tagFor={(i) => tagOf.box(i)} errors={parsed.errors} />
      <EntryList title="Goli" hint="Goli wastage, in grams." kind="goli" state={state} setState={setState} tagFor={(i) => tagOf.goli(i)} errors={parsed.errors} />
      <EntryList title="Other deduction" hint="Anything else to take off G, in grams. Give each a name." kind="extra" state={state} setState={setState} tagFor={(i) => tagOf.extra(i)} errors={parsed.errors} nameLabel="Name" />

      <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={handF} aria-label="Type F by hand" onChange={(e) => setHandF(e.target.checked)} />
          Type F by hand instead of {state.pct || "1"}% of E
        </label>
        {handF && (
          <Field label="F (g)" error={parsed.errors.fOverride}>
            <input className={`${inputClass} w-40`} inputMode="decimal" value={state.fOverride} onChange={(e) => setState({ ...state, fOverride: e.target.value })} aria-label="F typed by hand" />
          </Field>
        )}
      </div>

      <h2 className="text-lg font-semibold">Result</h2>
      {result ? (
        <>
          <ResultTable r={result} tags={tags} pctBps={parsed.pctBps ?? 100} handF={handF} />
          <IBox iMg={result.I} />
          <p className="text-xs text-stone-500">A positive I means the karigar owes the shop metal. A negative I means the shop owes the karigar.</p>
        </>
      ) : (
        <Alert kind="info">{parsed.outcome && !parsed.outcome.ok ? parsed.outcome.message : "Type the weights. Rows left empty are ignored. Weights marked in red need fixing."}</Alert>
      )}

      <Field label="Notes (optional)">
        <textarea className={inputClass} rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes" />
      </Field>
      {editing && (
        <Field label="Why are you changing this sheet?">
          <input className={inputClass} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} aria-label="Reason for the change" />
        </Field>
      )}
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <button className={btnPrimary} disabled={busy || !result} onClick={() => void save()}>
          {busy ? "Saving..." : editing ? "Save changes" : "Save hisaab"}
        </button>
        <a className={btnSecondary} href={editing ? `#/karigar/${karigarId}/hisaab/${initial.id}` : `#/karigar/${karigarId}/hisaab`}>
          Cancel
        </a>
      </div>
    </section>
  );
}

function NewHisaabPage({ karigarId }: { karigarId: string }) {
  const [data, setData] = useState<HisaabListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listHisaab(karigarId).then(setData).catch((e) => setError(errorText(e, "Could not load this karigar.")));
  }, [karigarId]);
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <p className="text-stone-500">Loading...</p>;
  return <HisaabForm karigarId={karigarId} karigarName={data.karigar.name} initial={null} previousMg={data.previousMg} />;
}

// ---- the sheet page ----

function SheetPage({ karigarId, id, edit, revision }: { karigarId: string; id: string; edit: boolean; revision?: number }) {
  const { can } = useAuth();
  const [d, setD] = useState<HisaabDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const [voidError, setVoidError] = useState<string | null>(null);
  // Reload when the route changes too (after a change is saved the same sheet page opens again, and must show the new version).
  useEffect(() => {
    setD(null);
    getHisaab(id, revision).then(setD).catch((e) => setError(errorText(e, "Could not load this sheet.")));
  }, [id, revision, edit]);
  if (error) return <Alert>{error}</Alert>;
  if (!d) return <p className="text-stone-500">Loading...</p>;
  if (edit && !d.voidedAt && !d.isEarlierVersion) return <HisaabForm karigarId={karigarId} karigarName={d.karigarName} initial={d} previousMg={d.previousMg} />;

  const entryRows = (title: string, list: { label: string; weightMg: number }[], tagFor: (i: number) => string) =>
    list.length === 0 ? null : (
      <div className="bg-white border border-stone-200 rounded-xl p-4">
        <h3 className="font-semibold mb-1">{title}</h3>
        <ul className="text-sm flex flex-col gap-0.5">
          {list.map((e, i) => (
            <li key={i}>
              <span className="inline-block w-10 font-semibold">{tagFor(i)}</span>
              <span className="tabular-nums">{grams(e.weightMg)}</span>
              {e.label ? <span className="text-stone-600"> {e.label}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    );

  async function doVoid() {
    setVoidError(null);
    try {
      setD(await voidHisaab(id, reason.trim()));
      setVoiding(false);
    } catch (e) {
      setVoidError(errorText(e, "Could not void this sheet."));
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <a href={`#/karigar/${karigarId}/hisaab`} className="text-sm underline text-stone-600">
            {d.karigarName}: hisaab
          </a>
          <h1 className="text-2xl font-semibold">
            Hisaab of {niceDate(d.sheetDate)}
            {d.voidedAt && <span className="ml-3 text-sm text-red-700 border border-red-200 rounded px-1.5 py-0.5 align-middle">voided</span>}
          </h1>
          <p className="text-sm text-stone-500">
            {d.isEarlierVersion ? `Earlier version (the current one is newer).` : d.revisionNo > 1 ? `Version ${d.revisionNo}.` : ""}
            {d.voidedAt && ` Voided: ${d.voidReason}`}
          </p>
        </div>
        <div className={`flex gap-2 ${pcOnly}`}>
          <button className={btnSecondary} onClick={() => navigate(`/print/karigar-hisaab/${d.id}`)}>
            Print
          </button>
          {can("karigar.edit") && !d.voidedAt && !d.isEarlierVersion && (
            <>
              <button className={btnSecondary} onClick={() => navigate(`/karigar/${karigarId}/hisaab/${d.id}/edit`)}>
                Change
              </button>
              <button className={`${btnSecondary} text-red-700`} onClick={() => setVoiding(true)}>
                Void
              </button>
            </>
          )}
        </div>
      </div>
      {d.revisionNo > 1 && !d.isEarlierVersion && (
        <p className="text-sm text-stone-600">
          Earlier versions:{" "}
          {Array.from({ length: d.revisionNo - 1 }, (_, i) => i + 1).map((n) => (
            <a key={n} className="underline mr-2" href={`#/karigar/${karigarId}/hisaab/${d.id}?revision=${n}`}>
              Version {n}
            </a>
          ))}
        </p>
      )}
      <ResultTable r={d.result} tags={tagsOfDetail(d)} pctBps={d.pctBps} handF={d.fOverrideMg !== null} />
      <IBox iMg={d.result.I} />
      <p className="text-xs text-stone-500">A positive I means the karigar owes the shop metal. A negative I means the shop owes the karigar.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {entryRows("Given", d.given, (i) => tagOf.given(i, d.given[i]!.separate) + (d.given[i]!.separate ? " (kept apart)" : ""))}
        {entryRows("Received", d.received, tagOf.received)}
        {entryRows("Box", d.box, tagOf.box)}
        {entryRows("Goli", d.goli, tagOf.goli)}
        {entryRows("Other deductions", d.extra, tagOf.extra)}
      </div>
      {d.notes && <p className="text-sm text-stone-700">Notes: {d.notes}</p>}
      {voiding && (
        <Modal title="Void this sheet" onClose={() => setVoiding(false)}>
          <p className="text-sm text-stone-600">The sheet stays on record, marked void, and no longer counts as the previous account.</p>
          <Field label="Why?">
            <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} aria-label="Reason for voiding" autoFocus />
          </Field>
          {voidError && <Alert>{voidError}</Alert>}
          <div className="flex gap-2">
            <button className={btnPrimary} disabled={reason.trim().length < 3} onClick={() => void doVoid()}>
              Void sheet
            </button>
            <button className={btnSecondary} onClick={() => setVoiding(false)}>
              Cancel
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

/** `#/karigar/<id>/hisaab`, `.../new`, `.../<sheet>`, `.../<sheet>/edit`, `.../<sheet>?revision=N`. `rest` is what follows `hisaab`. */
export function HisaabRoute({ karigarId, rest }: { karigarId: string; rest: string[] }) {
  const [first = "", second] = rest.map((p) => p.split("?")[0]!);
  if (first === "") return <HisaabListPage karigarId={karigarId} />;
  if (first === "new") return <NewHisaabPage karigarId={karigarId} />;
  const revision = Number(/revision=(\d+)/.exec(rest.join("/"))?.[1] ?? "") || undefined;
  return <SheetPage karigarId={karigarId} id={first} edit={second === "edit"} revision={revision} />;
}
