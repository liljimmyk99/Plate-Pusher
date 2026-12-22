import { Database, HardDriveDownload, Keyboard, List, Server, ShieldCheck, SlidersHorizontal, UserRound, type LucideIcon } from "lucide-react";
import { SETTINGS_PATH } from "../../shell/navigation";

export type SectionId = "account" | "preferences" | "shortcuts" | "muscle-groups" | "data" | "server" | "admin" | "backups";

export const PHONE_GROUPS = ["You", "Your lists", "Data & server", "Admin"] as const;

export interface SettingsSection {
  id: SectionId;
  label: string;
  Icon: LucideIcon;
  /** The phone list's group heading. */
  group: (typeof PHONE_GROUPS)[number];
  /** The phone list's second line. */
  hint: string;
  /** Only admins see it; members get "Page not found". */
  adminOnly?: boolean;
}

/** Settings' sections in the desktop tabs' order (root AGENTS.md §6, use case 15). */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: "account", label: "Account", Icon: UserRound, group: "You", hint: "Profile, password, devices" },
  { id: "preferences", label: "Preferences", Icon: SlidersHorizontal, group: "You", hint: "Weekly goal, accent, logging" },
  { id: "shortcuts", label: "Keyboard shortcuts", Icon: Keyboard, group: "You", hint: "What each key does, and on or off" },
  { id: "muscle-groups", label: "Muscle groups", Icon: List, group: "Your lists", hint: "Add, reorder, deprecate" },
  { id: "data", label: "Data", Icon: Database, group: "Data & server", hint: "Export, imports, delete all data" },
  { id: "server", label: "Server", Icon: Server, group: "Data & server", hint: "Connection and versions" },
  { id: "admin", label: "Admin", Icon: ShieldCheck, group: "Admin", hint: "Status and accounts", adminOnly: true },
  { id: "backups", label: "Backups", Icon: HardDriveDownload, group: "Admin", hint: "Nightly snapshots", adminOnly: true },
];

/**
 * A section's address.
 *
 * @param id - The section.
 * @returns The path.
 */
export const settingsPath = (id: SectionId) => `${SETTINGS_PATH}/${id}`;
