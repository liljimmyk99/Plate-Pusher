import { readPrefs, writePrefs } from "@/lib/prefs";

/**
 * Whether the sidebar is collapsed to its icon rail: a per-device UI
 * preference in the shared `prefs` key (web/AGENTS.md).
 */
export function readSidebarCollapsed(): boolean {
  return readPrefs().sidebarCollapsed === true;
}

export function writeSidebarCollapsed(collapsed: boolean): void {
  writePrefs({ sidebarCollapsed: collapsed });
}
