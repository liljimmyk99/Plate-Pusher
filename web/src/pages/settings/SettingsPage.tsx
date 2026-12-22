import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link, Navigate, NavLink, useParams } from "react-router";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { useMe, useSessions } from "../../api";
import { displayName, isAdmin } from "../../shell/me";
import { SETTINGS_PATH } from "../../shell/navigation";
import { NotFoundPage } from "../NotFoundPage";
import { Page } from "../Page";
import { BackupHealthBadge } from "./backups/BackupsSection";
import { SectionContent } from "./SectionContent";
import { PHONE_GROUPS, SETTINGS_SECTIONS, settingsPath, type SectionId, type SettingsSection } from "./sections";

const DESCRIPTION = "Your account, how Plate Pusher works for you, and the lists behind your workouts.";

/**
 * Settings (root §6, use case 15; web/AGENTS.md "Settings"). Desktop: tabs above one section at a
 * time (`/settings/<section>`). Phone: `/settings` is a grouped list and each section opens on its
 * own screen with a way back.
 *
 * @returns The page. An unknown section, or an admin one for a member, is "Page not found".
 */
export function SettingsPage() {
  const { section: sectionId } = useParams();
  const mobile = useIsMobile();
  const admin = isAdmin(useMe().data);
  const section = SETTINGS_SECTIONS.find((s) => s.id === sectionId && (admin || !s.adminOnly));

  if (sectionId !== undefined && !section) return <NotFoundPage />;
  if (!section) {
    if (!mobile) return <Navigate to={settingsPath("account")} replace />;
    return (
      <Page title="Settings" description={DESCRIPTION}>
        <PhoneList admin={admin} />
      </Page>
    );
  }

  const panel = (
    <div className="flex max-w-[760px] min-w-0 flex-col gap-4">
      <SectionContent id={section.id} />
    </div>
  );

  if (mobile) {
    return (
      <Page title={section.label}>
        <Link to={SETTINGS_PATH} className="-mt-3 inline-flex min-h-11 w-fit items-center gap-1 text-sm font-semibold text-link no-underline">
          <ChevronLeft aria-hidden="true" className="size-4" />
          All settings
        </Link>
        {panel}
      </Page>
    );
  }

  return (
    <Page title="Settings" description={DESCRIPTION}>
      <div className="flex flex-col gap-6">
        <DesktopNav current={section.id} admin={admin} />
        {panel}
      </div>
    </Page>
  );
}

const tab =
  "-mb-px flex min-h-11 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-medium text-muted-foreground no-underline hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:font-semibold aria-[current=page]:text-foreground";

/**
 * The desktop tabs: one per section, with the server this browser talks to on the right. Links keep
 * focus on themselves (the page heading doesn't take it).
 *
 * @param props - The current section, and whether to show the admin tabs.
 * @returns The navigation.
 */
function DesktopNav({ current, admin }: { current: SectionId; admin: boolean }) {
  return (
    <nav aria-label="Settings sections" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-border">
      <ul className="m-0 flex list-none flex-wrap gap-1 p-0">
        {SETTINGS_SECTIONS.filter((s) => s.id !== "server" && (admin || !s.adminOnly)).map(({ id, label }) => (
          <li key={id}>
            <NavLink to={settingsPath(id)} state={{ focus: true }} className={tab}>
              {label}
              {id === "backups" && (
                <>
                  {" "}
                  <BackupHealthBadge />
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
      <NavLink
        to={settingsPath("server")}
        state={{ focus: true }}
        className={cn(tab, "border-b-0 text-meta", current === "server" && "font-semibold")}
      >
        Server · {window.location.host}
      </NavLink>
    </nav>
  );
}

/**
 * The phone's first row: who is signed in and on how many devices.
 *
 * @returns The link to Account.
 */
function ProfileRow() {
  const name = displayName(useMe().data);
  const count = useSessions().data?.length;
  return (
    <Link
      to={settingsPath("account")}
      className="flex min-h-14 items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-foreground no-underline hover:bg-accent"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[15px] font-semibold">{name}</span>{" "}
        <span className="text-meta text-muted-foreground">
          {count === undefined ? "Signed in" : `${count} ${count === 1 ? "device" : "devices"}`}
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
    </Link>
  );
}

/**
 * The phone's section list, grouped.
 *
 * @param props - Whether to show the admin group.
 * @returns The navigation.
 */
function PhoneList({ admin }: { admin: boolean }) {
  return (
    <nav aria-label="Settings sections" className="flex flex-col gap-5">
      <ProfileRow />
      {PHONE_GROUPS.filter((g) => admin || g !== "Admin").map((group) => {
        const headingId = `settings-group-${group.replaceAll(/\W+/g, "-").toLowerCase()}`;
        return (
          <div key={group} className="flex flex-col gap-2">
            <h2 id={headingId} className="m-0 px-1 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
              {group}
            </h2>
            <ul aria-labelledby={headingId} className="m-0 flex list-none flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card p-0">
              {SETTINGS_SECTIONS.filter((s) => s.group === group && (admin || !s.adminOnly)).map((s) => (
                <PhoneRow key={s.id} section={s} />
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/**
 * One row of the phone list: icon, name, hint and chevron.
 *
 * @param props - The section.
 * @returns The row.
 */
function PhoneRow({ section: { id, label, hint, Icon } }: { section: SettingsSection }) {
  return (
    <li>
      <Link to={settingsPath(id)} className="flex min-h-14 items-center gap-3 px-4 py-2.5 text-foreground no-underline hover:bg-accent">
        <Icon aria-hidden="true" className="size-[18px] flex-none text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[15px] font-semibold">{label}</span>{" "}
          <span className="truncate text-meta text-muted-foreground">{hint}</span>
        </span>
        {id === "backups" && <BackupHealthBadge />}
        <ChevronRight aria-hidden="true" className="size-4 flex-none text-muted-foreground" />
      </Link>
    </li>
  );
}
