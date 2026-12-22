import { useState, type FormEvent } from "react";
import { KeyRound, UserPlus } from "lucide-react";
import {
  ApiError,
  errorMessage,
  fieldErrors,
  useAdminUsers,
  useCreateAdminUser,
  useResetAdminUserPassword,
  type AdminUser,
} from "@/api";
import { FormField } from "@/components/FormField";
import { GeneratePasswordButton } from "@/components/GeneratePasswordButton";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { PasswordInput } from "@/components/PasswordInput";
import { PasswordRequirements } from "@/components/PasswordRequirements";
import { SectionCard } from "@/components/SectionCard";
import { Segmented } from "@/components/Segmented";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { shortDate } from "@/lib/dates";
import { newPasswordRules } from "@/lib/password";
import { toast } from "@/lib/toast";

/**
 * Admin → Users: every account, Add user and Reset password.
 *
 * @returns The tab.
 */
export function UsersTab() {
  const users = useAdminUsers();
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<AdminUser | null>(null);

  return (
    <SectionCard
      title="Users"
      description="There is no sign-up: you add the accounts. Each person's data stays private to them."
      action={
        <Button onClick={() => setAdding(true)}>
          <UserPlus aria-hidden="true" />
          Add user
        </Button>
      }
    >
      {users.isPending ? (
        <LoadingSection label="users" rows={3} />
      ) : users.isError ? (
        <LoadError message={errorMessage(users.error)} onRetry={() => void users.refetch()} />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {users.data.map((u) => (
            <li key={u.id} aria-label={u.username} className="flex flex-wrap items-center gap-3 rounded-lg border bg-background px-3 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {u.display_name ?? u.username}
                  <Badge variant={u.role === "admin" ? "info" : "archived"}>{u.role === "admin" ? "Admin" : "Member"}</Badge>
                  {u.must_change_password && <Badge variant="planned">Must change password</Badge>}
                </span>
                <span className="text-meta text-muted-foreground">
                  {`@${u.username} · ${u.last_active ? `last active ${shortDate(u.last_active)}` : "never signed in"}`}
                </span>
              </span>
              <Button size="sm" variant="outline" aria-label={`Reset password for ${u.username}`} onClick={() => setResetting(u)}>
                <KeyRound aria-hidden="true" />
                Reset password
              </Button>
            </li>
          ))}
        </ul>
      )}
      {adding && <AddUserDialog onClose={() => setAdding(false)} />}
      {resetting && <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />}
    </SectionCard>
  );
}

/**
 * The password field with its live checklist and Generate button, shared by both dialogs.
 *
 * @param props - The label, the password and `onChange`, and the error, if any.
 * @returns The fields.
 */
function NewPasswordFields({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <FormField label={label} error={error}>
        {(control) => (
          <div className="flex gap-2">
            <PasswordInput
              {...control}
              autoComplete="new-password"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              visible={show}
              onVisibleChange={setShow}
              className="flex-1"
            />
            <GeneratePasswordButton
              onGenerate={(pw) => {
                onChange(pw);
                setShow(true);
              }}
            />
          </div>
        )}
      </FormField>
      <PasswordRequirements rules={newPasswordRules({ next: value })} />
    </div>
  );
}

/**
 * The switch that makes the person choose their own password at next sign-in.
 *
 * @param props - Whether it is on, and `onChange`.
 * @returns The switch.
 */
function MustChange({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <Switch checked={checked} onCheckedChange={onChange} aria-label="Ask them to choose their own password at next sign-in" />
      Ask them to choose their own password at next sign-in
    </label>
  );
}

/**
 * The Add user dialog.
 *
 * @param props - `onClose`, called when it is closed or the user is added.
 * @returns The dialog.
 */
function AddUserDialog({ onClose }: { onClose: () => void }) {
  const create = useCreateAdminUser();
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [password, setPassword] = useState("");
  const [must, setMust] = useState(true);
  const errors = create.error instanceof ApiError ? fieldErrors(create.error) : {};
  const ready = username.trim() !== "" && newPasswordRules({ next: password }).every((r) => r.ok);

  /**
   * Creates the user, then says so and closes.
   *
   * @param e - The form's submit event.
   */
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || create.isPending) return;
    create.mutate(
      { username: username.trim(), display_name: name.trim() || undefined, role, password, must_change_password: must },
      {
        onSuccess: (u) => {
          toast(`Added ${u.username}`);
          onClose();
        },
      },
    );
  }

  const taken = create.error instanceof ApiError && create.error.code === "username_taken";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Add user</DialogTitle>
            <DialogDescription>Give them a username and a first password to sign in with. Tell them both yourself; nothing is emailed.</DialogDescription>
          </DialogHeader>
          <FormField label="Username" error={taken ? "That username is already taken." : errors.username}>
            {(control) => <Input {...control} value={username} maxLength={64} autoComplete="off" onChange={(e) => setUsername(e.target.value)} />}
          </FormField>
          <FormField label="Display name (optional)">
            {(control) => <Input {...control} value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />}
          </FormField>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold">Role</span>
            <Segmented
              label="Role"
              value={role}
              onChange={setRole}
              options={[
                { value: "member", label: "Member" },
                { value: "admin", label: "Admin" },
              ]}
              className="self-start"
            />
          </div>
          <NewPasswordFields label="Initial password" value={password} onChange={setPassword} error={errors.password} />
          <MustChange checked={must} onChange={setMust} />
          {create.isError && !taken && Object.keys(errors).length === 0 && <ErrorAlert>{errorMessage(create.error)}</ErrorAlert>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || create.isPending}>
              {create.isPending ? "Adding…" : "Add user"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The Reset password dialog.
 *
 * @param props - The user, and `onClose`, called when it is closed or the password is reset.
 * @returns The dialog.
 */
function ResetPasswordDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const reset = useResetAdminUserPassword();
  const [password, setPassword] = useState("");
  const [must, setMust] = useState(true);
  const ready = newPasswordRules({ next: password }).every((r) => r.ok);
  const errors = reset.error instanceof ApiError ? fieldErrors(reset.error) : {};

  /**
   * Sets the password, then says so and closes.
   *
   * @param e - The form's submit event.
   */
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || reset.isPending) return;
    reset.mutate(
      { id: user.id, password, must_change_password: must },
      {
        onSuccess: () => {
          toast(`Password reset for ${user.username}`);
          onClose();
        },
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{`Reset password for ${user.username}`}</DialogTitle>
            <DialogDescription>This signs them out on every device. Tell them the new password yourself.</DialogDescription>
          </DialogHeader>
          <NewPasswordFields label="New password" value={password} onChange={setPassword} error={errors.password} />
          <MustChange checked={must} onChange={setMust} />
          {reset.isError && Object.keys(errors).length === 0 && <ErrorAlert>{errorMessage(reset.error)}</ErrorAlert>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || reset.isPending}>
              {reset.isPending ? "Resetting…" : "Reset password"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
