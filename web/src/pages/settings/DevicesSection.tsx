import { useState } from "react";
import { errorMessage, useRevokeSession, useSessions } from "@/api";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { shortDate } from "@/lib/dates";

type Confirm = { id: string; label: string } | "others" | null;

/**
 * A count of devices in words.
 *
 * @param n - The count.
 * @returns The text, e.g. "2 devices".
 */
const devices = (n: number) => `${n} ${n === 1 ? "device" : "devices"}`;

/**
 * Signed-in devices: each session, Sign out per device, and Sign out everywhere else, both behind a
 * confirm dialog. A table on desktop, a list on a phone.
 *
 * @returns The section.
 */
export function DevicesSection() {
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const mobile = useIsMobile();
  const [confirm, setConfirm] = useState<Confirm>(null);
  const list = sessions.data ?? [];
  const others = list.filter((s) => !s.current);
  /**
   * A device's Sign out button, which asks first.
   *
   * @param id - The session's id.
   * @param label - The device's label.
   * @returns The button.
   */
  const signOut = (id: string, label: string) => (
    <Button {...phoneSize} variant="ghost" aria-label={`Sign out ${label}`} onClick={() => setConfirm({ id, label })}>
      Sign out
    </Button>
  );
  // 48px targets on a phone (web/AGENTS.md).
  const phoneSize = mobile ? ({ size: "default", className: "h-12" } as const) : ({ size: "sm" } as const);
  const thisDevice = <Badge variant="info">This device</Badge>;

  return (
    <SectionCard
      title="Signed-in devices"
      description="Each sign-in lasts 30 days. Signing one out ends it right away."
      action={
        <Button variant="outline" {...phoneSize} disabled={others.length === 0 || revoke.isPending} onClick={() => setConfirm("others")}>
          Sign out everywhere else
        </Button>
      }
    >
      {sessions.isPending ? (
        <LoadingSection label="devices" />
      ) : sessions.isError ? (
        <LoadError message={errorMessage(sessions.error)} onRetry={() => void sessions.refetch()} />
      ) : list.length === 0 ? (
        <p className="m-0 text-muted-foreground">No signed-in devices.</p>
      ) : mobile ? (
        <ul className="m-0 flex list-none flex-col divide-y divide-border p-0">
          {list.map((s) => (
            <li key={s.id} aria-label={s.device_label} className="flex min-h-16 items-center gap-2 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-2 font-semibold">
                  {s.device_label}
                  {s.current && thisDevice}
                </span>
                <span className="text-meta text-muted-foreground">{`Signed in ${shortDate(s.created_at)} · last active ${shortDate(s.last_used_at)}`}</span>
              </span>
              {!s.current && signOut(s.id, s.device_label)}
            </li>
          ))}
        </ul>
      ) : (
        <Table className="min-w-[520px]">
          <TableHeader>
            <TableRow>
              <TableHead>Device</TableHead>
              <TableHead>Signed in</TableHead>
              <TableHead>Last active</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((s) => (
              <TableRow key={s.id} aria-label={s.device_label}>
                <TableCell>
                  <span className="flex flex-wrap items-center gap-2 font-semibold">
                    {s.device_label}
                    {s.current && thisDevice}
                  </span>
                </TableCell>
                <TableCell className="tabular-nums">{shortDate(s.created_at)}</TableCell>
                <TableCell className="tabular-nums">{shortDate(s.last_used_at)}</TableCell>
                <TableCell className="text-right">{!s.current && signOut(s.id, s.device_label)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {revoke.isError && <ErrorAlert>{errorMessage(revoke.error)}</ErrorAlert>}

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          {confirm === "others" ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Sign out everywhere else?</AlertDialogTitle>
                <AlertDialogDescription>{`${others.length === 1 ? "1 other device" : `${others.length} other devices`} (${others.map((s) => s.device_label).join(", ")}) ${others.length === 1 ? "is" : "are"} signed out now and need your password to get back in. This browser stays signed in. A workout in progress stays saved.`}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={() => revoke.mutate("others")}>{`Sign out ${devices(others.length)}`}</AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : (
            confirm && (
              <>
                <AlertDialogHeader>
                  <AlertDialogTitle>{`Sign out ${confirm.label}?`}</AlertDialogTitle>
                  <AlertDialogDescription>
                    It's signed out now and needs your password to get back in. This browser stays signed in. A workout in progress stays saved.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => revoke.mutate(confirm.id)}>Sign out device</AlertDialogAction>
                </AlertDialogFooter>
              </>
            )
          )}
        </AlertDialogContent>
      </AlertDialog>
    </SectionCard>
  );
}
