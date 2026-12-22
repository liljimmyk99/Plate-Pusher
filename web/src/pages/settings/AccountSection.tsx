import { LogOut } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { FormField } from "@/components/FormField";
import { ErrorAlert } from "@/components/LoadError";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errorMessage, fieldErrors, useMe, useUpdateMe, type Schemas } from "../../api";
import { ChangePasswordForm, useSession } from "../../auth";
import { toast } from "../../lib/toast";
import { roleLabel } from "../../shell/me";
import { DevicesSection } from "./DevicesSection";

/**
 * Account: profile, password and sign out, and signed-in devices.
 *
 * @returns The section's cards.
 */
export function AccountSection() {
  const me = useMe().data;
  return (
    <>
      {/* Keyed on what is saved, so the field starts from it. */}
      {me && <ProfileCard key={`${me.id}:${me.display_name}`} me={me} />}
      <PasswordCard />
      <DevicesSection />
    </>
  );
}

/**
 * Profile: the display name, which you can change. An emptied field is saved as none.
 *
 * @param props - The signed-in user as saved.
 * @returns The card.
 */
function ProfileCard({ me }: { me: Schemas["Me"] }) {
  const [name, setName] = useState(me.display_name ?? "");
  const update = useUpdateMe();
  const fieldError = fieldErrors(update.error).display_name;
  const next = name.trim() || null;
  const dirty = next !== me.display_name;

  /**
   * Saves the name.
   *
   * @param event - The form's submit event.
   */
  function submit(event: FormEvent) {
    event.preventDefault();
    if (dirty) update.mutate(next, { onSuccess: () => toast("Profile saved") });
  }

  return (
    <SectionCard title="Profile" description={`@${me.username} · ${roleLabel(me)}. An admin manages your username and role.`}>
      <form className="flex max-w-[420px] flex-col items-start gap-4" onSubmit={submit} noValidate>
        <FormField label="Display name" error={fieldError} className="w-full">
          {(control) => <Input {...control} autoComplete="name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />}
        </FormField>
        {update.isError && !fieldError && <ErrorAlert>{errorMessage(update.error)}</ErrorAlert>}
        <Button type="submit" disabled={!dirty || update.isPending}>
          {update.isPending ? "Saving…" : "Save changes"}
        </Button>
      </form>
    </SectionCard>
  );
}

/**
 * Password & sign-in: change password (in a dialog) and sign out of this browser.
 *
 * @returns The card.
 */
function PasswordCard() {
  const session = useSession();
  const [changing, setChanging] = useState(false);
  return (
    <SectionCard title="Password & sign-in">
      <div className="flex flex-col divide-y divide-border">
        <Row title="Password" hint="Changing it signs you out on your other devices.">
          <Button variant="outline" onClick={() => setChanging(true)}>
            Change password
          </Button>
        </Row>
        <Row title="Sign out" hint="Sign out of Plate Pusher in this browser. A workout in progress stays saved.">
          <Button variant="outline" onClick={() => void session.signOut().catch(() => {})}>
            <LogOut aria-hidden="true" />
            Sign out
          </Button>
        </Row>
      </div>
      <Dialog open={changing} onOpenChange={setChanging}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change password</DialogTitle>
            <DialogDescription>Enter your current password, then the new one twice.</DialogDescription>
          </DialogHeader>
          <ChangePasswordForm
            currentLabel="Current password"
            secondary={
              <Button type="button" variant="outline" onClick={() => setChanging(false)}>
                Cancel
              </Button>
            }
            onChanged={() => {
              setChanging(false);
              toast("Password changed");
            }}
          />
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
}

/**
 * A title and hint with an action beside them.
 *
 * @param props - The two texts and the action.
 * @returns The row.
 */
function Row({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-meta text-muted-foreground">{hint}</span>
      </div>
      {children}
    </div>
  );
}
