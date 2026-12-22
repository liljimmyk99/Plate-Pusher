import { ChevronRight, LogOut, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useMe } from "../../api";
import { useSession } from "../../auth";
import { displayName, isAdmin } from "../../shell/me";
import { MORE_ITEMS } from "../../shell/navigation";
import { Page } from "../Page";

const box = "m-0 flex list-none flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card p-0";
const row = "flex min-h-16 w-full items-center gap-3.5 px-4 text-left text-foreground no-underline hover:bg-accent";

/**
 * A row's icon, name and description, with a chevron.
 *
 * @param props - The icon and the two texts.
 * @returns The row's contents, for a link or a button.
 */
function RowContent({ Icon, label, description }: { Icon: LucideIcon; label: string; description: ReactNode }) {
  return (
    <>
      <Icon aria-hidden="true" className="size-[22px] flex-none text-info" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[15px] font-semibold">{label}</span>
        <span className="text-xs text-muted-foreground">{description}</span>
      </span>
      <ChevronRight aria-hidden="true" className="size-[18px] flex-none" />
    </>
  );
}

/**
 * The phone's fifth tab: the screens that aren't on the tab bar, and Sign out.
 *
 * @returns The page.
 */
export function MorePage() {
  const me = useMe().data;
  const session = useSession();
  const admin = isAdmin(me);

  return (
    <Page title="More">
      <div className="flex flex-col gap-3.5">
        <ul className={box}>
          {MORE_ITEMS.filter((i) => admin || !i.adminOnly).map((i) => (
            <li key={i.path}>
              <Link to={i.path} className={row}>
                <RowContent {...i} />
              </Link>
            </li>
          ))}
        </ul>
        <div className={box}>
          <button
            type="button"
            className={`${row} cursor-pointer border-0 bg-transparent`}
            // Revokes this session on the server; AuthGate then shows Sign in.
            onClick={() => void session.signOut().catch(() => {})}
          >
            <RowContent Icon={LogOut} label="Sign out" description={`${displayName(me)} · @${me?.username ?? ""}`} />
          </button>
        </div>
      </div>
    </Page>
  );
}
