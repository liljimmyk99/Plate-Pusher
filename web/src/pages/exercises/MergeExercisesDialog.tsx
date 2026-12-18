import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";
import { errorMessage, fieldErrors, unwrap, useLibMutation, useMuscleGroups, type Exercise } from "@/api";
import { FormField } from "@/components/FormField";
import { ErrorAlert } from "@/components/LoadError";
import { MuscleGroupPicker, type GroupChoice } from "@/components/library/MuscleGroupPicker";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { mergeMismatch, mergeRows } from "@/lib/merge";
import { toast } from "@/lib/toast";
import { primaryGroup, secondaryGroups } from "@/lib/m7shim";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Merge exercises (use case 19): name the new exercise, its muscle groups and
 * notes, and every variation it takes over; then a warning that it can't be
 * undone before anything changes.
 */
export function MergeExercisesDialog({
  sources,
  open,
  onOpenChange,
  onMerged,
}: {
  sources: Exercise[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMerged: (e: Exercise) => void;
}) {
  return open && sources.length > 0 ? <MergeBody sources={sources} onClose={() => onOpenChange(false)} onMerged={onMerged} /> : null;
}

function MergeBody({ sources, onClose, onMerged }: { sources: Exercise[]; onClose: () => void; onMerged: (e: Exercise) => void }) {
  const groups = useMuscleGroups(true).data ?? [];
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [name, setName] = useState(sources[0].name);
  const [choice, setChoice] = useState<GroupChoice>({
    primary: primaryGroup(sources[0]),
    secondary: secondaryGroups(sources[0]),
  });
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState(() => mergeRows(sources));
  const merge = useLibMutation((api) =>
    unwrap(
      api.POST("/v1/exercises/merge", {
        body: {
          name: name.trim(),
          // shortcut: M7 shim, replaced by #232 (the notes field goes; notes live on variations).
          muscle_group_ids: [...(choice.primary ? [choice.primary] : []), ...choice.secondary],
          sources: sources.map((e) => e.id),
          variations: rows.map((r) => ({
            variation_id: r.variationId,
            name: r.name.trim(),
          })),
        },
      }),
    ),
  );

  const mismatch = mergeMismatch(sources);
  const names = rows.map((r) => r.name.trim().toLowerCase());
  const problem =
    mismatch ??
    (!name.trim()
      ? "Name the new exercise."
      : !choice.primary
        ? "Pick at least one muscle group."
        : names.some((n) => !n)
          ? "Name every variation."
          : new Set(names).size !== names.length
            ? "Variation names must be different."
            : null);
  const errors = fieldErrors(merge.error);

  const move = (i: number, by: number) =>
    setRows((rs) => {
      const next = [...rs];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });

  function run() {
    merge.mutate(undefined, {
      onSuccess: (e) => {
        toast(`Merged into ${e.name}`);
        onClose();
        onMerged(e);
      },
      onError: () => setStep("form"),
    });
  }

  const sourceNames = sources.map((e) => e.name).join(", ");
  return (
    <>
      <Dialog open={step === "form"} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <form
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!problem) setStep("confirm");
            }}
          >
            <DialogHeader>
              <DialogTitle>{`Merge ${plural(sources.length, "exercise")}`}</DialogTitle>
              <DialogDescription>
                {`${sourceNames} become one new exercise. Each one's variations, targets, routines and history move over as variations of it.`}
              </DialogDescription>
            </DialogHeader>
            {mismatch && <ErrorAlert>{mismatch}</ErrorAlert>}
            {merge.isError && <ErrorAlert>{errorMessage(merge.error)}</ErrorAlert>}
            <FormField label="New exercise name" error={errors.name}>
              {(c) => <Input {...c} value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />}
            </FormField>
            <MuscleGroupPicker groups={groups} value={choice} onChange={setChoice} />
            <p className="m-0 -mt-3 text-meta text-muted-foreground">
              An exercise tagged with other groups keeps them on its variations, so analytics don't shift
            </p>
            <FormField label="How-to notes" description="Each exercise's own notes move to its variations">
              {(c) => <Textarea {...c} value={notes} maxLength={4000} rows={3} onChange={(e) => setNotes(e.target.value)} />}
            </FormField>
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-1.5 p-0 text-sm font-semibold">Variations</legend>
              <ol className="m-0 flex list-none flex-col gap-2 p-0">
                {rows.map((r, i) => (
                  <li key={r.variationId} className="flex items-center gap-2 rounded-lg border bg-background p-2">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <Input
                        aria-label={`Name for ${r.source} · ${r.from}`}
                        value={r.name}
                        maxLength={80}
                        autoComplete="off"
                        onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                      />
                      <span className="text-meta text-muted-foreground">{`From ${r.source} · ${r.from}`}</span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={`Move ${r.name || r.from} up`}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={`Move ${r.name || r.from} down`}
                      disabled={i === rows.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown aria-hidden />
                    </Button>
                  </li>
                ))}
              </ol>
            </fieldset>
            <DialogFooter>
              {problem && !mismatch && <p className="m-0 mr-auto self-center text-meta text-muted-foreground">{problem}</p>}
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={Boolean(problem)}>
                Continue
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={step === "confirm"} onOpenChange={(o) => !o && !merge.isPending && setStep("form")}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Merge into ${name.trim()}?`}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-3 text-left">
                <ul className="m-0 list-disc pl-5">
                  <li>{`${sourceNames} will be removed from your library.`}</li>
                  <li>{`${plural(rows.length, "variation")} move to ${name.trim()}, with their variants, targets, routines and history.`}</li>
                  <li>The old names are kept as aliases, so imports still match them.</li>
                </ul>
                <p className="m-0 font-semibold text-foreground">This can't be undone.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={merge.isPending}>Back</AlertDialogCancel>
            <Button variant="destructive" disabled={merge.isPending} onClick={run}>
              Merge exercises
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
