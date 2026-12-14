import { ChevronsUpDown, LogOut, Settings, Shield } from "lucide-react";
import { Link, useMatch } from "react-router";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { useMe } from "../api";
import { useSession } from "../auth";
import { displayName, initials, isAdmin, roleLabel } from "./me";
import { ADMIN_PATH, SETTINGS_PATH } from "./navigation";
import { isApplePlatform } from "./platform";

/** Links inside the menu keep the menu's text colour, not the link colour. */
const linkItem = "min-h-11 text-inherit no-underline";

/** The initials on the accent colour. Decorative: the name is always shown or announced beside it. */
export function UserAvatar({ name, size = "default" }: { name: string; size?: "default" | "lg" }) {
  return (
    <Avatar size={size} aria-hidden="true" className="size-9">
      {/* The initials are drawn by CSS, not page text: they're decoration, and
          as text they'd count as part of the profile button's visible label
          without being in its accessible name (WCAG 2.5.3, Label in Name). */}
      <AvatarFallback
        data-initials={initials(name)}
        className="bg-primary text-sm font-semibold text-primary-foreground after:content-[attr(data-initials)]"
      />
    </Avatar>
  );
}

/**
 * The profile button at the foot of the sidebar and its menu (root AGENTS.md
 * §10, design canvas "Profile menu"): avatar with initials, display name and
 * role; the menu opens above it with the name and @username, Settings, Admin
 * (admins only) and Sign out. On the Settings page the button shows as active.
 * Radix supplies the menu behaviour (focus, arrow keys, Esc, outside click)
 * and aria-haspopup / aria-expanded on the trigger.
 */
export function ProfileMenu({ collapsed }: { collapsed: boolean }) {
  const me = useMe().data;
  const { isMobile, setOpenMobile } = useSidebar();
  const onSettings = useMatch({ path: SETTINGS_PATH, end: false }) !== null;
  const name = displayName(me);
  const role = roleLabel(me);
  const closeSheet = () => isMobile && setOpenMobile(false);

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              // Includes the visible name and role, so speech input can say
              // what's on screen (WCAG 2.5.3, Label in Name).
              aria-label={`Account menu for ${name} ${role}`}
              title={collapsed ? name : undefined}
              data-active-page={onSettings || undefined}
              className={cn(
                "min-h-14 cursor-pointer rounded-xl border border-sidebar-border px-2.5 text-sidebar-foreground",
                "data-[state=open]:border-input data-[state=open]:bg-sidebar-accent",
                onSettings && "border-sidebar-primary bg-sidebar-accent",
              )}
            >
              <UserAvatar name={name} />
              <span className="flex min-w-0 flex-1 flex-col gap-px group-data-[collapsible=icon]:sr-only">
                <span className="truncate text-sm font-semibold">{name}</span>{" "}
                <span className="text-xs text-sidebar-muted-foreground">{role}</span>
              </span>
              <ChevronsUpDown
                aria-hidden="true"
                className="size-4! text-sidebar-muted-foreground group-data-[collapsible=icon]:hidden"
              />
            </SidebarMenuButton>
          </DropdownMenuTrigger>

          <AccountMenuContent side="top" align="start" onNavigate={closeSheet} />
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/**
 * The account menu's contents: name and @username, Settings, Admin (admins
 * only) and Sign out. Shared by the sidebar's profile button and the phone
 * top bar's avatar. `onNavigate` runs when a link is chosen.
 */
export function AccountMenuContent({
  side,
  align,
  onNavigate,
}: {
  side: "top" | "bottom";
  align: "start" | "end";
  onNavigate?: () => void;
}) {
  const me = useMe().data;
  const session = useSession();
  const name = displayName(me);
  const role = roleLabel(me);
  const admin = isAdmin(me);
  const apple = isApplePlatform();

  return (
    <DropdownMenuContent
      // Radix labels the menu by its trigger; "Account" reads better.
      aria-label="Account"
      aria-labelledby={undefined}
      side={side}
      align={align}
      sideOffset={8}
      collisionPadding={12}
      className="w-(--radix-dropdown-menu-trigger-width) min-w-[240px] rounded-xl p-1.5"
    >
      <div className="mb-1 border-b border-border px-2.5 pt-2.5 pb-3">
        <div className="truncate text-sm font-semibold">{name}</div>
        <div className="truncate text-xs text-muted-foreground">{`@${me?.username ?? ""} · ${role}`}</div>
      </div>

      <DropdownMenuItem asChild className={linkItem}>
        <Link to={SETTINGS_PATH} onClick={onNavigate} aria-keyshortcuts={apple ? "Meta+," : "Control+,"}>
          <Settings aria-hidden="true" />
          Settings
        </Link>
      </DropdownMenuItem>
      {admin && (
        <DropdownMenuItem asChild className={linkItem}>
          <Link to={ADMIN_PATH} onClick={onNavigate}>
            <Shield aria-hidden="true" />
            <span className="flex-1">Admin</span>
            <Badge variant="info" aria-hidden="true">
              Admins only
            </Badge>
          </Link>
        </DropdownMenuItem>
      )}

      <DropdownMenuSeparator />
      <DropdownMenuItem
        className="min-h-11 text-danger-alert-foreground focus:text-danger-alert-foreground"
        onSelect={() => {
          // Revokes this session on the server; AuthGate then shows Sign in.
          session.signOut().catch(() => {});
        }}
      >
        <LogOut aria-hidden="true" className="text-current" />
        Sign out
      </DropdownMenuItem>
    </DropdownMenuContent>
  );
}
