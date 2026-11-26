/**
 * The two shortcuts, always shown with the keys of the computer in use: ⌘ ⇧ on a Mac, Ctrl Shift on Windows,
 * Linux and ChromeOS. Chrome has no Windows-key or Fn modifier for extensions, so Ctrl is the Windows counterpart
 * of ⌘ (as in Chrome's own shortcuts). The manifest sets the same keys per platform.
 */
type UAData = { platform?: string };

export function isMac(): boolean {
  const nav = navigator as Navigator & { userAgentData?: UAData };
  const p = nav.userAgentData?.platform || navigator.platform || navigator.userAgent;
  return /mac|iphone|ipad/i.test(p);
}

/** Mark this article, or open and close the note. */
export const MARK_KEYS = () => (isMac() ? ["⌘", "⇧", "S"] : ["Ctrl", "Shift", "S"]);
/** Remove Cinnabar from this page. */
export const REMOVE_KEYS = () => (isMac() ? ["⌘", "⇧", "X"] : ["Ctrl", "Shift", "X"]);

/** As text, e.g. "⌘⇧S" or "Ctrl+Shift+S". */
export const keyText = (keys: string[]) => (isMac() ? keys.join("") : keys.join("+"));

/** Spelled out for screen readers, e.g. "Command Shift S". */
export const keyLabel = (keys: string[]) =>
  keys.map((k) => ({ "⌘": "Command", "⇧": "Shift", "⌥": "Option", "⌃": "Control" })[k] ?? k).join(" ");
