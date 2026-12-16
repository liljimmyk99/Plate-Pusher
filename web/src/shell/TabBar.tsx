import { Ellipsis, Play } from "lucide-react";
import { Link, NavLink, useLocation } from "react-router";
import { useCurrentWorkout } from "../api/workouts";
import { MORE_ITEMS, MORE_PATH, TAB_ITEMS, TODAY_PATH, WORKOUT_PATH, type NavItem } from "./navigation";

const tab =
  "flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-medium text-muted-foreground no-underline aria-[current=page]:font-semibold aria-[current=page]:text-primary";

function Tab({ path, label, Icon }: NavItem) {
  return (
    <NavLink to={path} end={path === TODAY_PATH} className={tab}>
      <Icon aria-hidden="true" className="size-[22px]" />
      {label}
    </NavLink>
  );
}

/** The phone navigation (below 768px), with Start or Resume raised in the middle. */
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
      {/* shortcut: Start goes to Today until the Start sheet lands (#210). */}
      <Link
        to={resume ? WORKOUT_PATH : TODAY_PATH}
        className="flex min-h-14 flex-col items-center justify-end gap-[3px] rounded-lg pb-1.5 text-[11px] font-semibold text-foreground no-underline"
      >
        <span className="-mt-[22px] flex size-[52px] items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Play aria-hidden="true" className="size-[22px]" />
        </span>
        {resume ? "Resume" : "Start"}
      </Link>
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
