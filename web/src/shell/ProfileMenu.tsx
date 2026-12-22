import { LogOut, Settings, Shield } from "lucide-react";
import { Link } from "react-router";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useMe } from "../api";
import { useSession } from "../auth";
import { displayName, initials, isAdmin, roleLabel } from "./me";
import { ADMIN_PATH, SETTINGS_PATH } from "./navigation";
import { isApplePlatform } from "./platform";

/** Links inside the menu keep the menu's text colour, not the link colour. */
const linkItem = "min-h-11 text-inherit no-underline";

/**
 * The initials on the accent colour. Decorative: the name is always shown or announced beside it.
 *
 * @param props - The name to take the initials from, and the avatar's size.
 * @returns The avatar.
 */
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
 * The account menu above the dock's avatar: name and @username, Settings, Admin (admins only) and
 * Sign out. Radix supplies focus, arrow keys, Esc and aria-haspopup / aria-expanded on the trigger.
 *
 * @returns The menu's content, for a `DropdownMenu`.
 */
export function AccountMenuContent() {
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
      side="top"
      align="end"
      sideOffset={8}
      collisionPadding={12}
      className="w-[240px] rounded-xl p-1.5"
    >
      <div className="mb-1 border-b border-border px-2.5 pt-2.5 pb-3">
        <div className="truncate text-sm font-semibold">{name}</div>
        <div className="truncate text-xs text-muted-foreground">{`@${me?.username ?? ""} · ${role}`}</div>
      </div>

      <DropdownMenuItem asChild className={linkItem}>
        <Link to={SETTINGS_PATH} aria-keyshortcuts={apple ? "Meta+," : "Control+,"}>
          <Settings aria-hidden="true" />
          Settings
        </Link>
      </DropdownMenuItem>
      {admin && (
        <DropdownMenuItem asChild className={linkItem}>
          <Link to={ADMIN_PATH}>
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
