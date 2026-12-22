import { ChevronLeft, ChevronRight, Database, History, List, SlidersHorizontal, User, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link, Navigate, NavLink, useParams } from "react-router";
import { SectionLabel } from "@/components/SectionLabel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { ACCENTS, savedAccent } from "@/theme/accent";
import { useMe, useMuscleGroups, useSettings } from "../../api";
import { useSession } from "../../auth";
import { displayName, isAdmin } from "../../shell/me";
import { SETTINGS_PATH } from "../../shell/navigation";
import { Page } from "../Page";
import { AccentSection } from "./AccentSection";
import { AccountSection, ProfileAvatar } from "./AccountSection";
import { ExportSection } from "./ExportSection";
import { GoalSection } from "./GoalSection";
import { LoggingSection } from "./LoggingSection";
import { MuscleGroupsSection } from "./MuscleGroupsSection";
import { RecentImportsSection } from "./RecentImportsSection";
import { BackupHealthBadge, BackupHealthValue, BackupsSection } from "./backups/BackupsSection";

type SectionId = "account" | "preferences" | "muscle-groups" | "data" | "backups";

const SECTIONS: Record<SectionId, { label: string; Icon: LucideIcon; render: () => ReactNode }> = {
  account: { label: "Account", Icon: User, /** Renders the Account section. @returns The section. */ render: () => <AccountSection /> },
  preferences: {
    label: "Preferences",
    Icon: SlidersHorizontal,
    /**
     * Renders the Preferences section.
     *
     * @returns Its cards.
     */
    render: () => (
      <>
        <GoalSection />
        <AccentSection />
        <LoggingSection />
        <p className="m-0 mx-1 text-meta text-muted-foreground">Plate Pusher is always dark, so there is no theme setting.</p>
      </>
    ),
  },
  "muscle-groups": { label: "Muscle groups", Icon: List, /** Renders the Muscle groups section. @returns The section. */ render: () => <MuscleGroupsSection /> },
  data: {
    label: "Data",
    Icon: Database,
    /**
     * Renders the Data section.
     *
     * @returns Its cards.
     */
    render: () => (
      <>
        <ExportSection />
        <RecentImportsSection />
      </>
    ),
  },
  backups: {
    label: "Backups",
    Icon: History,
    /**
     * Renders the Backups section.
     *
     * @returns The section.
     */
    render: () => <BackupsSection />,
  },
};

const USER_SECTIONS: SectionId[] = ["account", "preferences", "muscle-groups", "data"];
/**
 * A section's address.
 *
 * @param id - The section.
 * @returns The path.
 */
const sectionPath = (id: SectionId) => `${SETTINGS_PATH}/${id}`;

/**
 * Active muscle groups, for the menu's count (shares the Muscle groups section's query).
 *
 * @returns The count, or undefined until it has loaded.
 */
function useActiveGroupCount() {
  const groups = useMuscleGroups(true).data;
  return groups?.filter((g) => !g.deprecated).length;
}

/**
 * Settings (root §6, use case 15; web/AGENTS.md "Settings"): one route per section,
 * `/settings/<section>`. On desktop a section menu sits beside the section and `/settings` opens
 * Account; on a phone `/settings` is a grouped list and each section opens on its own screen with a
 * back button. Backups is for admins; anyone else sent there lands on Account.
 *
 * @returns The page, or a redirect to Account for an unknown section.
 */
export function SettingsPage() {
  const { section } = useParams();
  const mobile = useIsMobile();
  const admin = isAdmin(useMe().data);

  if (section === undefined && mobile) return <PhoneList admin={admin} />;
  const id = section as SectionId | undefined;
  if (!id || !(id in SECTIONS) || (id === "backups" && !admin)) return <Navigate to={sectionPath("account")} replace />;
  const { label, render } = SECTIONS[id];

  if (mobile) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <Button asChild variant="link" className="-ml-2 self-start px-2 text-base no-underline">
          <Link to={SETTINGS_PATH}>
            <ChevronLeft aria-hidden="true" />
            Settings
          </Link>
        </Button>
        <Page title={label}>{render()}</Page>
      </div>
    );
  }

  return (
    <Page title="Settings" description="Your account and how Plate Pusher works for you. Server-wide controls live in Admin.">
      <div className="flex flex-wrap items-start gap-8">
        <SectionMenu admin={admin} />
        <div className="flex max-w-[760px] min-w-0 flex-[999_1_520px] flex-col gap-4">{render()}</div>
      </div>
    </Page>
  );
}

const menuLink =
  "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground no-underline hover:bg-accent hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:text-foreground [&>svg]:size-4";

/**
 * The desktop section menu. Links keep focus on themselves (the page heading doesn't take it).
 *
 * @param props - Whether to show the admins' group.
 * @returns The menu.
 */
function SectionMenu({ admin }: { admin: boolean }) {
  const groupCount = useActiveGroupCount();
  /**
   * One link of the menu.
   *
   * @param id - The section.
   * @param extra - What to show after its name.
   * @returns The link.
   */
  const item = (id: SectionId, extra?: ReactNode) => {
    const { label, Icon } = SECTIONS[id];
    return (
      <NavLink key={id} to={sectionPath(id)} state={{ focus: true }} className={menuLink}>
        <Icon aria-hidden="true" />
        <span className="flex-1">{label}</span>{" "}
        {extra}
      </NavLink>
    );
  };
  return (
    <nav aria-label="Settings sections" className="flex max-w-60 flex-[1_1_210px] flex-col gap-0.5">
      {USER_SECTIONS.map((id) =>
        item(id, id === "muscle-groups" && groupCount !== undefined ? <Badge variant="outline">{groupCount}</Badge> : undefined),
      )}
      {admin && (
        <>
          <SectionLabel as="p" className="m-0 mx-3 mt-4 mb-1.5 border-t border-sidebar-border pt-3.5">
            Server · admins only
          </SectionLabel>
          {item("backups", <BackupHealthBadge />)}
        </>
      )}
      <p className="m-0 mx-3 mt-3.5 text-xs text-muted-foreground">
        Cards tagged “This device” are saved in this browser. Everything else follows your account.
      </p>
    </nav>
  );
}

const rowLink =
  "flex min-h-14 items-center gap-3 px-4 font-medium text-foreground no-underline hover:bg-accent [&+&]:border-t [&+&]:border-border";
const groupBox = "flex flex-col overflow-hidden rounded-xl border border-border bg-card";

/**
 * A phone row: the section's name, a short summary and a chevron.
 *
 * @param props - The section, and its summary.
 * @returns The row.
 */
function Row({ id, value }: { id: SectionId; value?: ReactNode }) {
  return (
    <Link to={sectionPath(id)} className={rowLink}>
      <span className="flex-1">{SECTIONS[id].label}</span>{" "}
      {value && <span className="text-meta text-muted-foreground tabular-nums">{value}</span>}
      <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
    </Link>
  );
}

/**
 * The saved accent colour's name.
 *
 * @returns The name, "Custom" for a hex.
 */
const accentLabel = () => {
  const a = savedAccent();
  return a in ACCENTS ? a[0].toUpperCase() + a.slice(1) : "Custom";
};

/**
 * `/settings` on a phone: profile card, sections, the admin group and Sign out.
 *
 * @param props - Whether to show the admins' group.
 * @returns The page.
 */
function PhoneList({ admin }: { admin: boolean }) {
  const me = useMe().data;
  const session = useSession();
  const goal = useSettings().data?.weekly_goal;
  const groupCount = useActiveGroupCount();
  const name = displayName(me);

  return (
    <Page title="Settings">
      <div className="flex flex-col gap-4">
        <Link to={sectionPath("account")} className={cn(groupBox, rowLink, "min-h-18 flex-row")}>
          <ProfileAvatar name={name} className="size-11 text-lg" />
          <span className="flex flex-1 flex-col">
            <span className="font-semibold">{name}</span>
            <span className="text-meta text-muted-foreground">Account · password, devices</span>
          </span>
          <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </Link>

        <div className={groupBox}>
          <Row id="preferences" value={[goal !== undefined && `Goal ${goal}`, accentLabel()].filter(Boolean).join(" · ")} />
          <Row id="muscle-groups" value={groupCount !== undefined ? `${groupCount} active` : undefined} />
          <Row id="data" value="Export, imports" />
        </div>

        {admin && (
          <>
            <SectionLabel as="h2" className="m-0 mx-1">
              Server · admins only
            </SectionLabel>
            <div className={groupBox}>
              <Row id="backups" value={<BackupHealthValue />} />
            </div>
          </>
        )}

        <Button
          type="button"
          variant="outline"
          className="mt-2 h-12 text-danger-alert-foreground"
          onClick={() => void session.signOut().catch(() => {})}
        >
          Sign out
        </Button>
      </div>
    </Page>
  );
}
