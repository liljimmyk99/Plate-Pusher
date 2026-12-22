import { StatusTab } from "../admin/StatusTab";
import { UsersTab } from "../admin/UsersTab";
import { AccentSection } from "./AccentSection";
import { AccountSection } from "./AccountSection";
import { DangerZone } from "./DangerZone";
import { ExportSection } from "./ExportSection";
import { GoalSection } from "./GoalSection";
import { LoggingSection } from "./LoggingSection";
import { MuscleGroupsSection } from "./MuscleGroupsSection";
import { RecentImportsSection } from "./RecentImportsSection";
import { ServerSection } from "./ServerSection";
import { ShortcutsSection } from "./ShortcutsSection";
import { BackupsSection } from "./backups/BackupsSection";
import type { SectionId } from "./sections";

/**
 * What each Settings section shows.
 *
 * @param props - The section's id.
 * @returns The section's cards.
 */
export function SectionContent({ id }: { id: SectionId }) {
  switch (id) {
    case "account":
      return <AccountSection />;
    case "preferences":
      return (
        <>
          <GoalSection />
          <AccentSection />
          <LoggingSection />
          <p className="m-0 mx-1 text-meta text-muted-foreground">Plate Pusher is always dark, so there is no theme setting.</p>
        </>
      );
    case "shortcuts":
      return <ShortcutsSection />;
    case "muscle-groups":
      return <MuscleGroupsSection />;
    case "data":
      return (
        <>
          <ExportSection />
          <RecentImportsSection />
          <DangerZone />
        </>
      );
    case "server":
      return <ServerSection />;
    case "admin":
      return (
        <>
          <StatusTab />
          <UsersTab />
        </>
      );
    case "backups":
      return <BackupsSection />;
  }
}
