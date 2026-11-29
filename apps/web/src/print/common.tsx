import type { ReactNode } from "react";
import { formatMoney, type SettingsSnapshot } from "@jewellery/shared";

/** A header snapshot: what was saved with the document (spec 003 R5). Older documents fall back to current settings. */
export type Header = SettingsSnapshot;

/** The business monogram: initials in a rotated diamond, used when no logo is uploaded (spec 014 R9). */
export function Monogram({ name }: { name: string }) {
  const initials = name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "BJ";
  return (
    <div className="p-logo" aria-hidden="true">
      <span>{initials}</span>
    </div>
  );
}

export function Brand({ header }: { header: Header }) {
  const b = header.business;
  return (
    <div className="p-brand">
      {header.logo ? <img src={header.logo.dataUrl} alt="" className="p-logo-img" /> : <Monogram name={b.legalName} />}
      <div>
        <div className="p-shop-name">{b.legalName.toUpperCase()}</div>
        {b.tagline && <div className="p-tagline">{b.tagline}</div>}
      </div>
    </div>
  );
}

export function ShopDetails({ header }: { header: Header }) {
  const b = header.business;
  const cityLine = [b.city, b.state, b.pincode].filter(Boolean).join(", ");
  const line1 = [...b.addressLines, cityLine].filter(Boolean).join(", ");
  const line2 = [
    b.gstin && `GSTIN: ${b.gstin}`,
    b.pan && `PAN: ${b.pan}`,
    `State Code: ${b.stateCode}`,
    b.phones.length > 0 && `Mobile: ${b.phones.join(", ")}`,
    b.email && b.email,
  ]
    .filter(Boolean)
    .join(" · ");
  if (!line1 && !line2) return null;
  return (
    <div className="p-shop-details">
      {line1 && <div>{line1}</div>}
      {line2 && <div>{line2}</div>}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="value">{children || "-"}</div>
    </div>
  );
}

export const money = (paise: number) => formatMoney(paise);
