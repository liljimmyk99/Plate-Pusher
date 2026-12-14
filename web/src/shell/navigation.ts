import { ChartLine, Dumbbell, History, House, ListChecks, Search, Upload, type LucideIcon } from "lucide-react";

export interface NavItem {
  path: string;
  label: string;
  Icon: LucideIcon;
  /** What the placeholder says until the screen is built, and in which milestone. */
  description: string;
}

export const TODAY_PATH = "/";

/** The sidebar, in the order root AGENTS.md §10 ("Navigation") fixes. */
export const NAV_ITEMS: readonly NavItem[] = [
  {
    path: TODAY_PATH,
    label: "Today",
    Icon: House,
    description: "Your workout in progress, this week's goal and a routine to start.",
  },
  {
    path: "/routines",
    label: "Routines",
    Icon: ListChecks,
    description: "Routines grouped by split day, built from your exercises and supersets.",
  },
  {
    path: "/exercises",
    label: "Exercises",
    Icon: Dumbbell,
    description: "Your exercise library, with variations, variants and how-to notes.",
  },
  {
    path: "/history",
    label: "History",
    Icon: History,
    description: "Every workout you've logged, week by week. Coming in M2.",
  },
  {
    path: "/search",
    label: "Search",
    Icon: Search,
    description: "Find exercises, routines and workouts.",
  },
  {
    path: "/analytics",
    label: "Analytics",
    Icon: ChartLine,
    description: "Volume, personal records, progression and streaks.",
  },
  {
    path: "/import",
    label: "Import",
    Icon: Upload,
    description: "Bring in past workouts from a Markdown table or a spreadsheet.",
  },
];

/** Pages reached from the profile menu rather than the sidebar. */
export const SETTINGS_PATH = "/settings";
export const ADMIN_PATH = "/admin";
