/**
 * Every web keyboard shortcut (root §6, use case 23). The key handler, Settings, the help
 * sheet, the palette and the dock hints all read this list; web/AGENTS.md lists it.
 *
 * `keys` are the alternatives that trigger an action. One key is written as
 * `keyName` reports it ("n", "?", "Mod+k"); a space makes a sequence ("g s").
 */
export interface Shortcut {
  id: string;
  group: ShortcutGroup;
  label: string;
  keys: readonly string[];
}

export type ShortcutGroup = "Create" | "Go to" | "App";

export const GROUPS: readonly ShortcutGroup[] = ["Create", "Go to", "App"];

export const SHORTCUTS: readonly Shortcut[] = [
  { id: "new-routine", group: "Create", label: "New routine", keys: ["n"] },
  { id: "save", group: "Create", label: "Save the open dialog", keys: ["Mod+Enter"] },
  { id: "close", group: "Create", label: "Cancel or close a dialog", keys: ["Esc"] },

  { id: "go-today", group: "Go to", label: "Today", keys: ["g t"] },
  { id: "go-routines", group: "Go to", label: "Routines", keys: ["g r"] },
  { id: "go-exercises", group: "Go to", label: "Exercises", keys: ["g e"] },
  { id: "go-history", group: "Go to", label: "History", keys: ["g h"] },
  { id: "go-analytics", group: "Go to", label: "Analytics", keys: ["g a"] },
  { id: "go-import", group: "Go to", label: "Import", keys: ["g i"] },
  { id: "go-settings", group: "Go to", label: "Settings", keys: ["g ,", "Mod+,"] },
  { id: "search", group: "Go to", label: "Search", keys: ["/", "g s"] },

  { id: "help", group: "App", label: "Show the shortcut list", keys: ["?"] },
  { id: "palette", group: "App", label: "Command palette", keys: ["Mod+k"] },
];

/**
 * A shortcut by its id.
 * @param id - The id; it must be in the list.
 * @returns The shortcut.
 */
export const shortcut = (id: string): Shortcut => SHORTCUTS.find((s) => s.id === id)!;

/**
 * A shortcut key as it is shown.
 * @param key - One entry of `keys`.
 * @param apple - Whether the platform calls Mod "⌘".
 * @returns For example "g then s", "⌘ + K" or "Ctrl + Enter".
 */
export function displayKey(key: string, apple: boolean): string {
  return key
    .split(" ")
    .map((part) => {
      const names = part.split("+");
      return names
        .map((n) => {
          if (n === "Mod") return apple ? "⌘" : "Ctrl";
          if (names.length > 1 && n.length === 1) return n.toUpperCase();
          return n;
        })
        .join(" + ");
    })
    .join(" then ");
}
