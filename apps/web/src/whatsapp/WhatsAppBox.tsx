import { useEffect, useState } from "react";
import { btnSecondary, inputClass } from "../customers/ui";
import { waLink, waNumber } from "./links";

export type WhatsAppPreset = { label: string; text: string };

/**
 * Message a customer on WhatsApp. The number starts as the customer's saved mobile and can be changed to any other
 * number typed here; it is never saved. The message is picked from presets and can be edited before WhatsApp opens.
 * Nothing is sent by the software: WhatsApp opens with the text ready and the person presses send there.
 */
export default function WhatsAppBox({ defaultPhone, presets, compact, id }: { defaultPhone?: string | null; presets: WhatsAppPreset[]; compact?: boolean; id: string }) {
  const [phone, setPhone] = useState(defaultPhone ?? "");
  const [choice, setChoice] = useState(0);
  const [text, setText] = useState(presets[0]?.text ?? "");
  // A changed customer or order brings a new number and new texts.
  useEffect(() => setPhone(defaultPhone ?? ""), [defaultPhone]);
  const signature = presets.map((p) => p.text).join("\u0001");
  useEffect(() => setText(presets[Math.min(choice, presets.length - 1)]?.text ?? ""), [signature, choice]);

  const href = waLink(phone, text);
  const typedOther = phone.trim() !== "" && waNumber(phone) !== waNumber(defaultPhone);
  const input = (
    <input
      className={`${inputClass} ${compact ? "w-40" : "w-48"}`}
      value={phone}
      onChange={(e) => setPhone(e.target.value)}
      inputMode="tel"
      placeholder="Mobile number"
      aria-label={`WhatsApp number ${id}`}
    />
  );
  const button = href ? (
    <a href={href} target="_blank" rel="noreferrer" className={btnSecondary} aria-label={`Open WhatsApp ${id}`}>
      WhatsApp
    </a>
  ) : (
    <span className="text-sm text-stone-500">{phone.trim() ? "Type a 10-digit mobile number" : "Type a mobile number"}</span>
  );
  if (compact) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        {defaultPhone && waNumber(defaultPhone) ? null : input}
        {button}
      </span>
    );
  }
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={`WhatsApp message ${id}`}>
      <div className="flex flex-wrap items-center gap-2">
        {input}
        {presets.length > 1 && (
          <select className={`${inputClass} w-56`} value={choice} onChange={(e) => setChoice(Number(e.target.value))} aria-label={`Message ${id}`}>
            {presets.map((p, i) => (
              <option key={p.label} value={i}>
                {p.label}
              </option>
            ))}
          </select>
        )}
        {button}
      </div>
      <textarea className={inputClass} rows={4} value={text} onChange={(e) => setText(e.target.value)} aria-label={`Message text ${id}`} />
      <p className="text-xs text-stone-500">{typedOther ? "This number is not saved on the customer. " : ""}WhatsApp opens with this message ready; you press send there.</p>
    </div>
  );
}
