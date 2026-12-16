export const isMac =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad|ipod/i.test(navigator.platform);

export const MOD = isMac ? "⌘" : "Ctrl";
export const SHIFT = isMac ? "⇧" : "Shift";
export const ALT = isMac ? "⌥" : "Alt";

/** Joins shortcut tokens Excalidraw-style: "⌘⇧]" on mac, "Ctrl+Shift+]" elsewhere. */
export function shortcutHint(...tokens: string[]): string {
  return isMac ? tokens.join("") : tokens.join("+");
}
