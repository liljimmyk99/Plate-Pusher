import { NavLink, useMatch } from "react-router";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMe } from "../api";
import { displayName } from "./me";
import { ADMIN_PATH, DOCK_ITEMS, SETTINGS_PATH, TODAY_PATH } from "./navigation";
import { AccountMenuContent, UserAvatar } from "./ProfileMenu";

const item =
  "flex h-14 min-w-[72px] flex-col items-center justify-center gap-1 rounded-[14px] px-2.5 text-[11px] font-medium text-muted-foreground no-underline hover:bg-accent hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:[&>svg]:text-primary";

/**
 * The floating navigation from 768px up: the screens, then the account menu.
 *
 * @returns The dock.
 */
export function Dock() {
  const name = displayName(useMe().data);
  const onSettings = useMatch({ path: SETTINGS_PATH, end: false }) !== null;
  const onAdmin = useMatch({ path: ADMIN_PATH, end: false }) !== null;

  return (
    // The full-width strip lets clicks through; only the dock itself takes them.
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-2">
      <div className="pointer-events-auto flex items-center gap-1 rounded-[22px] border border-input bg-card p-2 shadow-[var(--shadow-raised)]">
        <nav aria-label="Main" className="flex gap-1">
          {DOCK_ITEMS.map(({ path, label, Icon }) => (
            // NavLink sets aria-current; Today is "/", which must match exactly.
            <NavLink key={path} to={path} end={path === TODAY_PATH} className={item}>
              <Icon aria-hidden="true" className="size-5" />
              {label}
            </NavLink>
          ))}
        </nav>
        <span aria-hidden="true" className="mx-1 h-10 w-px bg-border" />
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Account menu for ${name}`}
            data-active-page={onSettings || onAdmin || undefined}
            className="flex size-11 cursor-pointer items-center justify-center rounded-full border-2 border-transparent outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[active-page]:border-primary"
          >
            <UserAvatar name={name} />
          </DropdownMenuTrigger>
          <AccountMenuContent />
        </DropdownMenu>
      </div>
    </div>
  );
}
