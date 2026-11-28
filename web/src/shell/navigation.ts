import { ChartLine, Dumbbell, History, House, ListChecks, Upload, type LucideIcon } from "lucide-react";

export interface NavItem {
  path: string;
  label: string;
  Icon: LucideIcon;
  /** What the placeholder says until the screen is built, and in which milestone. */
  description: string;
}

/** The sidebar, in the order root AGENTS.md §10 ("Navigation") fixes. */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    path: "/",
    label: "Today",
    Icon: House,
    description: "Your workout in progress, this week's goal and a routine to start. Coming with routines (M1) and logging (M2).",
  },
  {
    path: "/routines",
    label: "Routines",
    Icon: ListChecks,
    description: "Routines grouped by split day, built from your exercises and supersets. Coming in M1.",
  },
  {
    path: "/exercises",
    label: "Exercises",
    Icon: Dumbbell,
    description: "Your exercise library, with variations, variants and how-to notes. Coming in M1.",
  },
  {
    path: "/history",
    label: "History",
    Icon: History,
    description: "Every workout you've logged, week by week. Coming in M2.",
  },
  {
    path: "/analytics",
    label: "Analytics",
    Icon: ChartLine,
    description: "Volume, personal records, progression and streaks. Coming in M3.",
  },
  {
    path: "/import",
    label: "Import",
    Icon: Upload,
    description: "Bring in past workouts from a Markdown table or a spreadsheet. Coming in M4.",
  },
];

/** Pages reached from the profile menu rather than the sidebar. */
export const SETTINGS_PATH = "/settings";
export const ADMIN_PATH = "/admin";
