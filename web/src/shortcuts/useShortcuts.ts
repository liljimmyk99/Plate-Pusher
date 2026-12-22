import { useEffect, useRef } from "react";
import { shortcutsEnabled } from "./enabled";
import { SHORTCUTS } from "./registry";

/** How long the second key of a sequence ("g s") has to arrive. */
export const SEQUENCE_MS = 1000;

/** The first keys of the two-key sequences. */
const PREFIXES = new Set(SHORTCUTS.flatMap((s) => s.keys.filter((k) => k.includes(" ")).map((k) => k.split(" ")[0])));

/**
 * A key press as the registry writes it.
 * @param e - The key press.
 * @returns For example "n", "?", "Mod+k" or "Shift+Backspace".
 */
export function keyName(e: KeyboardEvent): string {
  // AltGr types [ ] { } on several layouts, and Windows reports it as Ctrl+Alt.
  const altGr = e.getModifierState?.("AltGraph") ?? false;
  const mod = !altGr && (e.metaKey || e.ctrlKey);
  const key = mod && e.key.length === 1 ? e.key.toLowerCase() : e.key;
  // Shift is already part of a printed character ("?"), so only named keys and Mod combos say it.
  const shift = e.shiftKey && (mod || key.length > 1);
  return `${mod ? "Mod+" : ""}${shift ? "Shift+" : ""}${key}`;
}

/**
 * True while typing in a field or using a control that takes letters itself.
 * @param target - What the key press went to.
 * @returns Whether to leave the key alone.
 */
function typing(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  return !!el?.closest(
    "input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=''], [contenteditable='true'], [role=combobox], [role=listbox], [role=menu]",
  );
}

/**
 * The dialog on top, if any. A confirmation on top wins, so nothing acts behind it.
 * @returns The element, or null.
 */
function topDialog(): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>("[role=dialog], [role=alertdialog]");
  return all[all.length - 1] ?? null;
}

/**
 * The app's one key listener (use case 23). Single keys and sequences are ignored
 * while typing, while a dialog is open and when turned off.
 * @param run - Runs an action by its shortcut id.
 */
export function useShortcuts(run: (id: string) => void) {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });

  useEffect(() => {
    let prefix = "";
    let timer = 0;

    /**
     * Matches one key press.
     * @param e - The key press, anywhere in the window.
     */
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || ["Shift", "Control", "Meta", "Alt"].includes(e.key)) return;
      const name = keyName(e);
      const dialog = topDialog();

      if (name === "Mod+Enter") {
        if (dialog?.getAttribute("role") !== "dialog") return;
        const button = dialog.querySelector<HTMLElement>("button[type=submit]");
        if (!button) return;
        e.preventDefault();
        button.click();
        return;
      }
      // ⌘, has always opened Settings from anywhere, even a field.
      if (name === "Mod+,") {
        e.preventDefault();
        latest.current("go-settings");
        return;
      }
      if (dialog) return;
      if (name === "Mod+k") {
        e.preventDefault();
        latest.current("palette");
        return;
      }
      if (typing(e.target) || e.altKey) return;

      const singles = shortcutsEnabled();
      const first = prefix;
      prefix = "";
      window.clearTimeout(timer);
      if (!singles || name.startsWith("Mod+")) return;
      if (!first && PREFIXES.has(name)) {
        prefix = name;
        timer = window.setTimeout(() => (prefix = ""), SEQUENCE_MS);
        e.preventDefault();
        return;
      }
      const wanted = first ? `${first} ${name}` : name;
      const found = SHORTCUTS.find((s) => s.keys.includes(wanted));
      if (!found) return;
      e.preventDefault();
      latest.current(found.id);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(timer);
    };
  }, []);
}
