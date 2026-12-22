import { useState } from "react";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMe } from "../../api";
import { ChangePasswordForm, useSession } from "../../auth";
import { toast } from "../../lib/toast";
import { displayName, initials, roleLabel } from "../../shell/me";
import { DevicesSection } from "./DevicesSection";

/**
 * A neutral avatar with initials. Decorative: the name is shown beside it.
 *
 * @param props - The name to take the initials from, and extra classes.
 * @returns The avatar.
 */
export function ProfileAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-14 shrink-0 items-center justify-center rounded-full border border-input bg-accent font-heading text-xl font-semibold", className)}
    >
      {initials(name)}
    </span>
  );
}

/**
 * Account: profile (read-only), change password, signed-in devices and Sign out.
 *
 * @returns The section's cards.
 */
export function AccountSection() {
  const me = useMe().data;
  const session = useSession();
  const name = displayName(me);
  // Remounting the form clears it after a successful change.
  const [formKey, setFormKey] = useState(0);

  return (
    <>
      <SectionCard title="Profile" description="How you appear in the app. An admin manages your username and role.">
        <div className="flex flex-wrap items-center gap-4">
          <ProfileAvatar name={name} />
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold">{name}</span>
            <span className="text-sm text-muted-foreground">{`@${me?.username ?? ""} · ${roleLabel(me)}`}</span>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Change password">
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

      <SectionCard
        title="Sign out"
        description="Sign out of Plate Pusher in this browser. A workout in progress stays saved."
        action={
          <Button type="button" variant="outline" onClick={() => void session.signOut().catch(() => {})}>
            Sign out
          </Button>
        }
      />
    </>
  );
}
