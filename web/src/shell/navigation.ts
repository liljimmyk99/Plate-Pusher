import { ChartLine, Dumbbell, History, House, ListChecks, Search, Settings, Shield, Upload, type LucideIcon } from "lucide-react";

export interface NavItem {
  path: string;
  label: string;
  Icon: LucideIcon;
}

export const TODAY_PATH = "/";
export const MORE_PATH = "/more";
export const WORKOUT_PATH = "/workout";

/** Pages reached from the avatar menu or More rather than the dock. */
export const SETTINGS_PATH = "/settings";
/** Admin is a Settings tab; the old `/admin` redirects here. */
export const ADMIN_PATH = `${SETTINGS_PATH}/admin`;

const today: NavItem = { path: TODAY_PATH, label: "Today", Icon: House };
const routines: NavItem = { path: "/routines", label: "Routines", Icon: ListChecks };
const exercises: NavItem = { path: "/exercises", label: "Exercises", Icon: Dumbbell };
const history: NavItem = { path: "/history", label: "History", Icon: History };
const search: NavItem = { path: "/search", label: "Search", Icon: Search };
const analytics: NavItem = { path: "/analytics", label: "Analytics", Icon: ChartLine };
const importing: NavItem = { path: "/import", label: "Import", Icon: Upload };

/** The desktop dock, in the order of root AGENTS.md use case 22. */
export const DOCK_ITEMS: readonly NavItem[] = [today, routines, exercises, history, search, analytics, importing];

/** The phone tab bar, either side of the Start/Resume button (More follows). */
export const TAB_ITEMS = { before: [today, routines], after: [history] } as const;

export interface MoreItem extends NavItem {
  description: string;
  adminOnly?: boolean;
}

/** The More screen on phones; More is the active tab on all of these. */
export const MORE_ITEMS: readonly MoreItem[] = [
  { ...exercises, description: "Library, variations, targets" },
  { ...search, description: "Exercises, routines, workouts" },
  { ...analytics, description: "Volume, progression, PRs" },
  { ...importing, description: "Markdown or spreadsheet" },
  { path: SETTINGS_PATH, label: "Settings", Icon: Settings, description: "Goal, accent, logging, export" },
  { path: ADMIN_PATH, label: "Admin", Icon: Shield, description: "Users and status · admins only", adminOnly: true },
];
