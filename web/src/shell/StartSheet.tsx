import { Plus, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { errorMessage, useRoutineGroups, useRoutines, useStartWorkout, type Routine } from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { lastDoneLabel, localToday } from "@/lib/dates";
import { toast } from "@/lib/toast";
import { RoutineGroupList } from "../pages/today/RoutineGroupList";

/**
 * When a routine was last done, for its row.
 *
 * @param r - The routine.
 * @returns "last done 3 days ago", or "never done".
 */
const lastDone = (r: Routine) => (r.last_done ? `last ${lastDoneLabel(r.last_done)}` : "never done");

/**
 * The sheet's body; Radix mounts it only while open, so the lists load on demand.
 *
 * @param props - `close`, which closes the sheet.
 * @returns The routine list and the Start Empty Workout button.
 */
function StartList({ close }: { close: () => void }) {
  const navigate = useNavigate();
  const routines = useRoutines();
  const groups = useRoutineGroups();
  const start = useStartWorkout();
  const list = routines.data ?? [];
  /**
   * Starts a workout, then closes the sheet and opens the workout; a failure shows as a toast.
   *
   * @param routineId - The routine to start, or undefined for an empty workout.
   */
  const begin = (routineId?: string) =>
    start.mutate(
      { routine_id: routineId, date: localToday() },
      {
        onSuccess: () => {
          close();
          void navigate("/workout");
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  const failed = routines.isError ? routines : groups.isError ? groups : null;
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {failed ? (
          <LoadError message={errorMessage(failed.error)} onRetry={() => void failed.refetch()} />
        ) : routines.isPending || groups.isPending ? (
          <LoadingSection label="routines" />
        ) : list.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0 text-muted-foreground">No routines yet. Build one from your exercises.</p>
            <Button asChild className="h-12">
              <Link to="/routines/new" onClick={close}>
                <Plus aria-hidden /> New routine
              </Link>
            </Button>
          </div>
        ) : (
          <RoutineGroupList
            routines={list}
            groups={groups.data ?? []}
            onStart={begin}
            disabled={start.isPending}
            meta={lastDone}
            buttonClassName="h-12"
          />
        )}
      </div>
      <Button
        variant="outline"
        className="h-13 w-full flex-none border-dashed border-planned-border bg-transparent text-base"
        disabled={start.isPending}
        onClick={() => begin()}
      >
        <Plus aria-hidden /> Start Empty Workout
      </Button>
    </>
  );
}

/**
 * The phone "Start a workout" sheet (use case 22), opened by `children` (the tab bar's Start
 * button): Today's grouped routine list and Start Empty Workout.
 *
 * @param props - The button that opens the sheet, as `children`.
 * @returns The button and its sheet.
 */
export function StartSheet({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{children}</SheetTrigger>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="max-h-[calc(100dvh-3.5rem)] gap-2.5 rounded-t-[20px] border-border bg-accent px-4 pt-3.5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between">
          <SheetTitle className="font-heading text-xl">Start a workout</SheetTitle>
          <SheetClose asChild>
            <Button variant="ghost" size="icon" className="size-12 text-muted-foreground" aria-label="Close">
              <XIcon aria-hidden className="size-6" />
            </Button>
          </SheetClose>
        </div>
        <SheetDescription className="sr-only">Pick a routine, most overdue first, or start an empty workout.</SheetDescription>
        <StartList close={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}
