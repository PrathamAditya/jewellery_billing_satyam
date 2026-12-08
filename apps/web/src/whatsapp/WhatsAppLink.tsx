import { btnSecondary } from "../customers/ui";
import { waLink } from "./links";

/**
 * A button that opens WhatsApp for a number typed on the screen. Hidden until the number is a valid 10-digit mobile.
 * `text` is the message that is ready in WhatsApp (editable there before sending).
 */
export default function WhatsAppLink({ phone, text, label = "WhatsApp", className, compact }: { phone: string | null | undefined; text?: string; label?: string; className?: string; compact?: boolean }) {
  const href = waLink(phone, text);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={className ?? (compact ? "text-sm underline" : btnSecondary)} aria-label={`${label} to ${phone}`}>
      {label}
    </a>
  );
}
