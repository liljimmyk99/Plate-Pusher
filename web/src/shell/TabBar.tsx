import { Ellipsis, Play } from "lucide-react";
import { Link, NavLink, useLocation } from "react-router";
import { useCurrentWorkout } from "../api/workouts";
import { MORE_ITEMS, MORE_PATH, TAB_ITEMS, TODAY_PATH, WORKOUT_PATH, type NavItem } from "./navigation";
import { StartSheet } from "./StartSheet";

const tab =
  "flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-medium text-muted-foreground no-underline aria-[current=page]:font-semibold aria-[current=page]:text-primary";

const centre =
  "flex min-h-14 flex-col items-center justify-end gap-[3px] rounded-lg pb-1.5 text-[11px] font-semibold text-foreground no-underline";
const centreIcon = (
  <span className="-mt-[22px] flex size-[52px] items-center justify-center rounded-full bg-primary text-primary-foreground">
    <Play aria-hidden="true" className="size-[22px]" />
  </span>
);

/**
 * One link in the tab bar.
 *
 * @param props - The screen's path, label and icon.
 * @returns The link.
 */
function Tab({ path, label, Icon }: NavItem) {
  return (
    <NavLink to={path} end={path === TODAY_PATH} className={tab}>
      <Icon aria-hidden="true" className="size-[22px]" />
      {label}
    </NavLink>
  );
}

/**
 * The phone navigation (below 768px), with Start (the Start sheet) or Resume raised in the middle.
 *
 * @returns The tab bar.
 */
export function TabBar() {
  const { pathname } = useLocation();
  const resume = Boolean(useCurrentWorkout().data);
  const onMore = [MORE_PATH, ...MORE_ITEMS.map((i) => i.path)].some((p) => pathname === p || pathname.startsWith(`${p}/`));

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 items-end border-t border-border bg-sidebar px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
    >
      {TAB_ITEMS.before.map((i) => (
        <Tab key={i.path} {...i} />
      ))}
      {resume ? (
        <Link to={WORKOUT_PATH} className={centre}>
          {centreIcon}
          Resume
        </Link>
      ) : (
        <StartSheet>
          <button type="button" className={centre}>
            {centreIcon}
            Start
          </button>
        </StartSheet>
      )}
      {TAB_ITEMS.after.map((i) => (
        <Tab key={i.path} {...i} />
      ))}
      <Link to={MORE_PATH} aria-current={onMore ? "page" : undefined} className={tab}>
        <Ellipsis aria-hidden="true" className="size-[22px]" />
        More
      </Link>
    </nav>
  );
}
