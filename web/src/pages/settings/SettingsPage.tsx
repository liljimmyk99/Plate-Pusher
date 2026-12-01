import { useState } from "react";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { useMe } from "../../api";
import { ChangePasswordForm, useSession } from "../../auth";
import { toast } from "../../lib/toast";
import { displayName, roleLabel } from "../../shell/me";
import { Page } from "../Page";
import { AccentSection } from "./AccentSection";
import { DevicesSection } from "./DevicesSection";
import { ExportSection } from "./ExportSection";
import { GoalSection } from "./GoalSection";
import { LoggingSection } from "./LoggingSection";
import { MuscleGroupsSection } from "./MuscleGroupsSection";

/**
 * Settings (use case 15), in the order web/AGENTS.md fixes: weekly goal,
 * accent colour, logging, muscle groups, change password, signed-in
 * devices, export data and account.
 */
export function SettingsPage() {
  const me = useMe().data;
  const session = useSession();
  // Remounting the form clears it after a successful change.
  const [formKey, setFormKey] = useState(0);

  return (
    <Page title="Settings">
      <GoalSection />
      <AccentSection />
      <LoggingSection />
      <MuscleGroupsSection />

      <SectionCard title="Change password" description="At least 12 characters. Changing it signs you out on your other devices.">
        <div className="max-w-[420px]">
          <ChangePasswordForm
            key={formKey}
            currentLabel="Current password"
            secondary={null}
            onChanged={() => {
              setFormKey((k) => k + 1);
              toast("Password changed");
            }}
          />
        </div>
      </SectionCard>

      <DevicesSection />

      <ExportSection />

      <SectionCard title="Account">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold">{displayName(me)}</span>
            <span className="text-sm text-muted-foreground">{`@${me?.username ?? ""} · ${roleLabel(me)}`}</span>
          </div>
          <Button type="button" variant="outline" onClick={() => void session.signOut().catch(() => {})}>
            Sign out
          </Button>
        </div>
      </SectionCard>
    </Page>
  );
}
