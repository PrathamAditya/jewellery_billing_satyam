import { useEffect, useState } from "react";
import { formatWeightGrams, signedGrams, type HisaabDetail, type SettingsSnapshot } from "@jewellery/shared";
import { api, ApiError } from "../api";
import { btnPrimary, btnSecondary } from "../customers/ui";
import { accountWords, tagOf } from "../karigar/hisaab";
import { niceDate } from "../rates/api";
import { navigate } from "../router";
import { Brand, ShopDetails } from "./common";

/** Karigar account sheet (hisaab), A4 portrait. Read-only: reprinting never changes anything. */
const g = (mg: number) => `${formatWeightGrams(Math.abs(mg))} g`;

export function HisaabPrintPage({ id }: { id: string }) {
  const [data, setData] = useState<{ d: HisaabDetail; header: SettingsSnapshot } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all([api<HisaabDetail>(`/api/karigar/accounts/${id}`), api<SettingsSnapshot>("/api/settings")])
      .then(([d, header]) => alive && setData({ d, header }))
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : "Could not load this sheet."));
    return () => {
      alive = false;
    };
  }, [id]);
  if (error) return <main className="p-6 text-stone-700"><p>{error}</p></main>;
  if (!data) return <main className="p-6 text-stone-700"><p>Loading...</p></main>;
  const { d, header } = data;
  const r = d.result;
  const words = accountWords(r.I);
  const list = (title: string, items: { label: string; weightMg: number }[], tag: (i: number) => string) =>
    items.length === 0 ? null : (
      <tr>
        <th scope="row" style={{ textAlign: "left", verticalAlign: "top", width: "22%" }}>{title}</th>
        <td>{items.map((e, i) => `${tag(i)} ${g(e.weightMg)}${e.label ? ` (${e.label})` : ""}`).join(",  ")}</td>
      </tr>
    );
  const calc: [string, string, string][] = [
    ["A", "Total given", g(r.A)],
    ["B", "Total received", g(r.B)],
    ["C", "Still with the karigar", g(r.C)],
    ["D", "Goli wastage", g(r.D)],
    ["E", `B less ${g(r.S)} kept apart`, `${signedGrams(r.E)} g`],
    ["F", d.fOverrideMg !== null ? "Typed by hand" : `${d.pctBps / 100}% of E`, `${signedGrams(r.F)} g`],
    ...(r.X > 0 ? ([["-", "Other deductions", g(r.X)]] as [string, string, string][]) : []),
    ["G", "A - B - C - D - F" + (r.X > 0 ? " - other deductions" : ""), `${signedGrams(r.G)} g`],
    ["H", "Previous account", `${signedGrams(r.H)} g`],
    ["I", "G + H", `${signedGrams(r.I)} g`],
  ];
  return (
    <>
      <div className="print-toolbar no-print">
        <button className={btnSecondary} onClick={() => navigate(`/karigar/${d.karigarId}/hisaab/${d.id}`)}>Back</button>
        <button className={btnPrimary} onClick={() => window.print()}>Print</button>
        <span className="text-xs text-stone-500">A4 paper, scale 100%.</span>
      </div>
      <div className="print-stage">
        <div className="page">
          <div>
            <header className="p-header">
              <div>
                <Brand header={header} />
                <ShopDetails header={header} />
              </div>
              <div className="p-invoice-title">
                <h1>Karigar Hisaab</h1>
                <div className="p-decorative-rule" style={{ marginLeft: "auto" }} />
                <p>{d.karigarName}</p>
              </div>
            </header>
            <div className="p-back-title">
              <div>
                <h1>{d.karigarName}</h1>
                <div className="p-back-sub">Account sheet of {niceDate(d.sheetDate)}{d.revisionNo > 1 ? ` (version ${d.revisionNo})` : ""}</div>
              </div>
            </div>
            {d.voidedAt && <div className="void-stamp">VOID</div>}
            <table className="p-data-table" style={{ marginTop: "8px" }}>
              <tbody>
                {list("Given", d.given, (i) => tagOf.given(i, d.given[i]!.separate) + (d.given[i]!.separate ? "*" : ""))}
                {list("Received", d.received, tagOf.received)}
                {list("Box", d.box, tagOf.box)}
                {list("Goli", d.goli, tagOf.goli)}
                {list("Other deductions", d.extra, tagOf.extra)}
              </tbody>
            </table>
            {d.given.some((e) => e.separate) && <p style={{ fontSize: "9px", marginTop: "4px" }}>* kept apart from the calculation of E.</p>}
            <table className="p-data-table" style={{ marginTop: "12px" }}>
              <thead>
                <tr><th style={{ width: "8%" }}></th><th>Working</th><th className="right" style={{ width: "26%" }}>Weight</th></tr>
              </thead>
              <tbody>
                {calc.map(([k, what, v]) => (
                  <tr key={k + what} style={k === "I" ? { fontWeight: 700 } : undefined}>
                    <td>{k}</td>
                    <td>{what}</td>
                    <td className="right">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ marginTop: "12px", fontSize: "13px", fontWeight: 700 }}>
              {words.text}{r.I !== 0 ? `: ${g(r.I)}` : ""}
            </p>
            {d.notes && <p style={{ marginTop: "6px", fontSize: "10px" }}>Notes: {d.notes}</p>}
          </div>
          <footer className="p-footer">
            <div className="p-footer-disclaimer">A positive I means the karigar owes the shop metal. A negative I means the shop owes the karigar.</div>
            <div className="p-signature"><div className="p-signature-line">Karigar's signature</div></div>
            <div className="p-signature"><div className="p-signature-line">Authorised Signatory</div></div>
          </footer>
        </div>
      </div>
    </>
  );
}
