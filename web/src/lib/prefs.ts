/**
 * Per-device UI preferences, all under the one `prefs` localStorage key
 * (web/AGENTS.md, Rules): accent colour, weight step, keep-screen-awake,
 * sidebar state, last-opened chart. Never workout data. Every read and write
 * survives blocked or broken storage.
 */
export const PREFS_KEY = "prefs";

export type Prefs = Record<string, unknown>;

type PrefsStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): PrefsStorage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readPrefs(storage: PrefsStorage | undefined = defaultStorage()): Prefs {
  try {
    const raw = storage?.getItem(PREFS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Prefs) : {};
  } catch {
    return {};
  }
}

/** Merges `patch` into the saved preferences. */
export function writePrefs(patch: Prefs, storage: PrefsStorage | undefined = defaultStorage()): void {
  try {
    storage?.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(storage), ...patch }));
  } catch {
    // Private mode or blocked storage: the choice lasts for this page only.
  }
}
