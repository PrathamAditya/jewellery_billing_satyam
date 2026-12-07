/**
 * The quick-create page sends the person to a screen and asks it to open one dialog straight away. The request is kept in
 * sessionStorage for one page load: the screen takes it (reads and clears it) when it is ready to show the dialog.
 */
export type OpenKind = "payment" | "creditnote" | "refund";
const KEY = "openOnLoad";

export function setOpenOnLoad(kind: OpenKind): void {
  try {
    sessionStorage.setItem(KEY, kind);
  } catch {
    /* private mode: the person presses the button on the page instead */
  }
}

/** True once, when the request was for `kind`. */
export function takeOpenOnLoad(kind: OpenKind): boolean {
  try {
    if (sessionStorage.getItem(KEY) !== kind) return false;
    sessionStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
