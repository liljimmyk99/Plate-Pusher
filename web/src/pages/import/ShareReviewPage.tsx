import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  ApiError,
  errorMessage,
  useImportShare,
  useMuscleGroups,
  usePreviewShare,
  useRoutineGroups,
  type ImportName,
  type ImportResolution,
  type ShareFile,
  type ShareImportRequest,
  type ShareReview,
} from "@/api";
import { StackedLabel } from "@/components/FormField";
import { ErrorAlert, LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { parsePounds } from "@/lib/weight";
import { shareLines, shareVariant, shareVariationName } from "@/lib/share";
import { toast } from "@/lib/toast";
import { Page } from "../Page";
import { GroupSelect } from "../routines/GroupSelect";
import { buildResolutions, pendingNames, type Choice, type Choices } from "./choices";
import { NewChoice, SimilarChoice, Warnings } from "./ImportReviewPage";

type Answer = { kind: "create" } | { kind: "group"; id: string };

/** The share the Import tab opened, passed in the router state (nothing is stored). */
export function ShareReviewPage() {
  const share = (useLocation().state as { share?: ShareFile } | null)?.share;
  if (!share) {
    return (
      <Page title="Review share">
        <p className="m-0 text-muted-foreground">There is no share to review. Paste it on the Import tab again.</p>
        <Button asChild variant="outline" className="self-start">
          <Link to="/import">Back to Import</Link>
        </Button>
      </Page>
    );
  }
  return <ShareLoader share={share} />;
}

function ShareLoader({ share }: { share: ShareFile }) {
  const preview = usePreviewShare(share);
  if (preview.isPending) {
    return (
      <Page title="Review share">
        <LoadingSection label="share" />
      </Page>
    );
  }
  if (preview.isError) {
    return (
      <Page title="Review share">
        <LoadError message={errorMessage(preview.error)} onRetry={() => void preview.refetch()} />
        <Button asChild variant="outline" className="self-start">
          <Link to="/import">Back to Import</Link>
        </Button>
      </Page>
    );
  }
  return <ShareForm share={share} review={preview.data} />;
}

const KIND_LABEL = { routine: "Shared routine", exercise: "Shared exercise", workout: "Shared workout", library: "Shared exercises" } as const;

/** "exercise|variation" (lower case, "" when unnamed): how a file variation is skipped. */
const skipKey = (ex: string, vn: string | null) => `${ex.toLowerCase()}|${(vn ?? "").toLowerCase()}`;

/** The exercise a name resolves to, once answered: its variations are what the file's variations map onto. */
function resolved(n: ImportName, c: Choice | undefined, all: { id: string; name: string; variations: NonNullable<ImportName["exercise"]>["variations"] }[]) {
  if (n.kind === "exact" || n.kind === "alias") return n.exercise;
  if (c?.action !== "same") return null;
  return n.similar.find((e) => e.id === c.exerciseId) ?? all.find((e) => e.id === c.exerciseId) ?? null;
}

function ShareForm({ share, review }: { share: ShareFile; review: ShareReview }) {
  const navigate = useNavigate();
  const importShare = useImportShare();
  const groups = useMuscleGroups(true);
  const routineGroups = useRoutineGroups();
  const [choices, setChoices] = useState<Choices>({});
  const [varMap, setVarMap] = useState<Record<string, string>>({}); // "exercise|variation" -> variation id
  const [existingNames, setExistingNames] = useState<Record<string, string>>({}); // exercise name in the file -> name for its unnamed variation
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [targets, setTargets] = useState<Record<string, string[]>>({});
  const [name, setName] = useState<string | null>(null);
  const [routineGroup, setRoutineGroup] = useState<string | null>(null);
  const [saveWorkout, setSaveWorkout] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());

  const isWorkout = share.kind === "workout";
  const withRoutine = share.kind === "routine" || (isWorkout && saveWorkout);
  const routineName = (name ?? review.routine_name).trim();
  const set = (n: string, c: Choice) => setChoices((all) => ({ ...all, [n]: c }));

  // Skipped variations, and exercises left with none, drop out of every question below.
  const canSkip = share.kind === "exercise" || share.kind === "library";
  const keptVariations = (ex: ShareFile["exercises"][number]) => ex.variations.filter((vn) => !skipped.has(skipKey(ex.name, shareVariationName(share, ex, vn))));
  const keptExercises = new Set(share.exercises.filter((ex) => keptVariations(ex).length > 0).map((ex) => ex.name.toLowerCase()));
  const keptGroups = new Set(
    share.exercises.flatMap((ex) => {
      const vs = keptVariations(ex);
      return vs.length === 0 ? [] : [...(ex.muscle_groups ?? []), ...vs.flatMap((vn) => vn.extra_groups ?? [])].map((g) => g.toLowerCase());
    }),
  );
  const names = review.names.filter((n) => keptExercises.has(n.name.toLowerCase()));
  const variants = review.variants.filter((v) => !skipped.has(skipKey(v.exercise, v.variation ?? null)));

  const pending = pendingNames(names, choices);
  const similar = names.filter((n) => n.kind === "similar");
  const created = names.filter((n) => n.kind === "new");
  const matched = names.filter((n) => n.kind === "exact" || n.kind === "alias");

  // A version 1 file names its groups elsewhere; it's never filtered.
  const unmatched = review.groups.filter((g) => !g.match && (share.version === 1 || keptGroups.has(g.name.toLowerCase())));
  const groupsPending = unmatched.filter((g) => !answers[g.name]);

  const needTargets = !share.includes_weights;
  const targetRows = variants.filter((v) => {
    if (!needTargets || v.status !== "new") return false;
    return shareVariant(share, v.ref)?.tracking === "weight_reps";
  });
  const targetsFor = (ref: string, count: number): number[] | null => {
    const fields = targets[ref] ?? [];
    const out = Array.from({ length: count }, (_, i) => parsePounds(fields[i] ?? ""));
    return out.every((w) => w !== null) ? (out as number[]) : null;
  };
  const stepCount = (ref: string) => shareVariant(share, ref)?.v.steps.length || 1;
  const targetsPending = targetRows.filter((v) => !targetsFor(v.ref, stepCount(v.ref)));

  const allExercises = useMemo(() => review.names.flatMap((n) => (n.exercise ? [n.exercise] : n.similar)), [review.names]);
  const naming = namingNeeded(share, names, choices, allExercises, varMap, skipped);
  const namesPending = naming.filter((x) => !existingNames[x.ex]?.trim());

  const reason = isWorkout && !saveWorkout
    ? "A shared workout is only a preview. Choose Save as routine to keep it."
    : pending.length > 0
      ? `${pending.length} exercise name${pending.length === 1 ? "" : "s"} still to answer.`
      : groupsPending.length > 0
        ? `Choose a muscle group for ${groupsPending.map((g) => g.name).join(", ")}.`
        : namesPending.length > 0
          ? `Name the variation ${namesPending.map((x) => x.target).join(", ")} already has.`
        : targetsPending.length > 0
          ? `Enter a target load for ${targetsPending.length} new variant${targetsPending.length === 1 ? "" : "s"}.`
          : withRoutine && routineName === ""
            ? "Name the routine."
            : "";

  const used = names.filter((n) => {
    const c = choices[n.name];
    return n.kind === "exact" || n.kind === "alias" || (n.kind === "similar" && c?.action === "same") || (n.kind === "new" && c?.action === "same");
  }).length;
  const newVariants = variants.filter((v) => v.status === "new").length;
  const summary = `Creates ${withRoutine ? "1 routine, " : ""}${names.length - used} exercise${names.length - used === 1 ? "" : "s"} and ${newVariants} variant${newVariants === 1 ? "" : "s"}; uses ${used} of your exercises`;

  function submit() {
    const body: ShareImportRequest = {
      share,
      resolutions: withExistingNames(buildResolutions(names, choices), naming, existingNames),
      variation_map: Object.entries(varMap)
        .filter(([k]) => !skipped.has(k.toLowerCase()))
        .map(([k, id]) => {
        const [exercise, variation] = k.split("|");
        return { exercise, variation: variation || null, variation_id: id };
      }),
      groups: unmatched.map((g) => {
        const a = answers[g.name]!;
        return a.kind === "create" ? { name: g.name, create: true } : { name: g.name, muscle_group_id: a.id };
      }),
      targets: targetRows.map((v) => {
        const ws = targetsFor(v.ref, stepCount(v.ref))!;
        const isDrop = shareVariant(share, v.ref)?.v.style === "drop";
        return isDrop ? { ref: v.ref, step_weights: ws } : { ref: v.ref, target_weight: ws[0] };
      }),
    };
    if (skipped.size > 0) {
      body.skip_variations = share.exercises.flatMap((ex) =>
        ex.variations.flatMap((vn) => {
          const variation = shareVariationName(share, ex, vn);
          return skipped.has(skipKey(ex.name, variation)) ? [{ exercise: ex.name, variation }] : [];
        }),
      );
    }
    if (withRoutine) {
      body.routine_name = routineName;
      if (routineGroup) body.routine_group_id = routineGroup;
    }
    if (isWorkout) body.save_as_routine = true;
    importShare.mutate(body, {
      onSuccess: (r) => {
        toast("Imported a copy.");
        navigate(r.routine_id ? `/routines/${r.routine_id}` : r.exercise_id ? `/exercises/${r.exercise_id}` : share.kind === "library" ? "/exercises" : "/import");
      },
    });
  }

  const err = importShare.error;
  const errText =
    err instanceof ApiError && err.code === "import_decisions_pending"
      ? "Some names still need an answer. Answer them above and try again."
      : err instanceof ApiError && err.code === "share_groups_pending"
        ? "Some muscle groups still need an answer."
        : err instanceof ApiError && err.code === "share_targets_pending"
          ? "Some new variants still need a target load."
          : err
            ? errorMessage(err)
            : "";

  return (
    <Page title={review.name} eyebrow={isWorkout ? "Shared workout · not in your history" : `${KIND_LABEL[review.kind]} · review`}>
      <SectionCard title={KIND_LABEL[review.kind]} description={isWorkout && !saveWorkout ? "Read-only. Nothing is added to your history, PRs, streaks or goals." : undefined}>
        <p className="m-0">{summary}</p>
        {!share.includes_weights && <p className="m-0 text-meta text-muted-foreground">The sender left the weights out. Set a target for each new variant below.</p>}
      </SectionCard>

      {isWorkout && (
        <SectionCard
          title="Shared workout · not in your history"
          action={
            <div className="flex gap-2">
              {!saveWorkout && <Button onClick={() => setSaveWorkout(true)}>Save as routine</Button>}
              <Button variant="ghost" asChild>
                <Link to="/import">Close</Link>
              </Button>
            </div>
          }
        >
          <ol aria-label="Shared sets" className="m-0 flex list-none flex-col gap-1.5 p-0 tabular-nums">
            {shareLines(share).slice(3).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ol>
        </SectionCard>
      )}

      {(!isWorkout || saveWorkout) && (
        <>
          {canSkip && <ChooseVariations share={share} skipped={skipped} onChange={setSkipped} />}
          {similar.length > 0 && (
            <SectionCard title="Similar names · same exercise?" description={`${similar.filter((n) => pending.includes(n)).length} still to decide.`}>
              <ul className="m-0 flex list-none flex-col gap-3 p-0">
                {similar.map((n) => (
                  <li key={n.name} aria-label={n.name} className="rounded-lg border bg-background p-3">
                    <SimilarChoice name={n} choice={choices[n.name]} onChange={(c) => set(n.name, c)} hideVariation />
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
          {created.length > 0 && (
            <SectionCard title="New exercises" description="Not in your library yet. Pick a muscle group to create each one, or match it to an exercise you already have.">
              <ul className="m-0 flex list-none flex-col gap-3 p-0">
                {created.map((n) => (
                  <li key={n.name} aria-label={n.name} className="rounded-lg border bg-background p-3">
                    <NewChoice name={n} choice={choices[n.name]} onChange={(c) => set(n.name, c)} hideVariation />
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
          {matched.length > 0 && (
            <SectionCard title="Matched exercises" description="Found in your library by name or saved alias">
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {matched.map((n) => (
                  <li key={n.name} aria-label={n.name} className="rounded-lg border bg-background px-3 py-2">
                    <span className="font-medium">{n.name}</span>
                    {n.exercise && n.exercise.name.toLowerCase() !== n.name.toLowerCase() && <span className="text-muted-foreground">{` → ${n.exercise.name}`}</span>}
                    <Warnings name={n} />
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}

          <VariationMapping
            share={share}
            names={names}
            choices={choices}
            all={allExercises}
            skipped={skipped}
            value={varMap}
            onChange={setVarMap}
            naming={naming}
            existingNames={existingNames}
            onExistingName={(ex, v) => setExistingNames({ ...existingNames, [ex]: v })}
          />

          {unmatched.length > 0 && (
            <SectionCard title="Muscle groups" description="These groups aren't in your list. Pick one of yours, or create it.">
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {unmatched.map((g) => {
                  const a = answers[g.name];
                  return (
                    <li key={g.name} aria-label={g.name} className="flex flex-wrap items-center gap-3 rounded-lg border bg-background px-3 py-2">
                      <span className="min-w-0 flex-1 font-medium">{g.name}</span>
                      <Select
                        value={a ? (a.kind === "create" ? "__create__" : a.id) : ""}
                        onValueChange={(v) => setAnswers({ ...answers, [g.name]: v === "__create__" ? { kind: "create" } : { kind: "group", id: v } })}
                      >
                        <SelectTrigger aria-label={`Muscle group for ${g.name}`} className="w-56">
                          <SelectValue placeholder="Choose…" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__create__">{`Create "${g.name}"`}</SelectItem>
                          {(groups.data ?? []).map((mg) => (
                            <SelectItem key={mg.id} value={mg.id}>
                              {mg.deprecated ? `${mg.name} (deprecated)` : mg.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </li>
                  );
                })}
              </ul>
            </SectionCard>
          )}

          {variants.some((v) => v.status === "existing") && (
            <SectionCard title="Variants you already have">
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {variants
                  .filter((v) => v.status === "existing")
                  .map((v) => (
                    <li key={v.ref} className="text-sm">
                      {`You have ${variantName(v)} ${v.label}${v.own_target ? ` ${v.own_target}` : ""}. Your target stays.`}
                    </li>
                  ))}
              </ul>
            </SectionCard>
          )}

          {targetRows.length > 0 && (
            <SectionCard title="Target loads" description="The sender left weights out. Enter the target for each new variant.">
              <ul className="m-0 flex list-none flex-col gap-3 p-0">
                {targetRows.map((v) => {
                  const n = stepCount(v.ref);
                  return (
                    <li key={v.ref} aria-label={variantName(v)} className="flex flex-wrap items-center gap-3 rounded-lg border bg-background px-3 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{variantName(v)}</span>
                        <span className="text-meta text-muted-foreground tabular-nums">{` ${v.label}`}</span>
                      </span>
                      {Array.from({ length: n }, (_, i) => (
                        <Input
                          key={i}
                          aria-label={`Target weight for ${v.exercise}${n > 1 ? `, step ${i + 1}` : ""}`}
                          inputMode="decimal"
                          className="h-11 w-20 text-center font-semibold tabular-nums"
                          value={targets[v.ref]?.[i] ?? ""}
                          onChange={(e) => {
                            const f = [...(targets[v.ref] ?? [])];
                            f[i] = e.target.value;
                            setTargets({ ...targets, [v.ref]: f });
                          }}
                        />
                      ))}
                      <span className="text-meta text-muted-foreground">lb</span>
                    </li>
                  );
                })}
              </ul>
            </SectionCard>
          )}

          {withRoutine && (
            <SectionCard title="Routine" description={review.routine_name_taken ? `You already have a routine with this name, so " (shared)" was added.` : undefined}>
              <div className="flex flex-wrap gap-4">
                <StackedLabel>
                  Routine name
                  <Input value={name ?? review.routine_name} maxLength={80} onChange={(e) => setName(e.target.value)} className="w-64" aria-invalid={routineName === "" ? true : undefined} />
                </StackedLabel>
                <GroupSelect groups={routineGroups.data ?? []} value={routineGroup} onChange={setRoutineGroup} />
              </div>
            </SectionCard>
          )}
        </>
      )}

      {errText && <ErrorAlert>{errText}</ErrorAlert>}
      <div className="sticky bottom-(--nav-clearance) -mx-1 flex flex-wrap items-center gap-3 border-t bg-background/95 px-1 py-3 backdrop-blur">
        <Button onClick={submit} disabled={Boolean(reason) || importShare.isPending} aria-describedby={reason ? "share-blocked" : undefined}>
          {importShare.isPending ? "Importing…" : "Import"}
        </Button>
        <Button variant="ghost" asChild>
          <Link to="/import">Cancel</Link>
        </Button>
        {reason && (
          <p id="share-blocked" className="m-0 text-meta text-muted-foreground">
            {reason}
          </p>
        )}
      </div>
    </Page>
  );
}

const AUTO = "__auto__";

/** "Exercise · Variation", or the exercise alone for an unnamed variation. */
const variantName = (v: { exercise: string; variation: string | null }) => (v.variation ? `${v.exercise} · ${v.variation}` : v.exercise);

type Target = NonNullable<ReturnType<typeof resolved>>;
type MapRow = { key: string; ex: string; vn: string | null; own: Target["variations"]; target: Target };

/** Each file variation of an exercise that resolves to one of yours, keyed "exercise|variation" ("" when unnamed). */
function mapRows(share: ShareFile, names: ImportName[], choices: Choices, all: Parameters<typeof resolved>[2], skipped: Set<string>): MapRow[] {
  return share.exercises.flatMap((ex) => {
    const n = names.find((x) => x.name === ex.name);
    const target = n ? resolved(n, choices[n.name], all) : null;
    if (!target) return [];
    const own = target.variations.filter((v) => !v.archived);
    return ex.variations.flatMap((vn) => {
      const name = shareVariationName(share, ex, vn);
      return skipped.has(skipKey(ex.name, name)) ? [] : [{ key: `${ex.name}|${name ?? ""}`, ex: ex.name, vn: name, own, target }];
    });
  });
}

/** Your variation with the file variation's name (ignoring case); an unnamed file variation lands on the matched or first one. */
const sameAs = (r: MapRow): MapRow["own"][number] | undefined =>
  r.vn === null ? ((("variation" in r.target ? r.target.variation : null) as MapRow["own"][number] | null) ?? r.own[0]) : r.own.find((v) => v.name?.toLowerCase() === r.vn!.toLowerCase());

/**
 * Exercises of yours whose only variation is unnamed, where the share creates
 * a second (named) one: that one has to be named too.
 */
function namingNeeded(share: ShareFile, names: ImportName[], choices: Choices, all: Parameters<typeof resolved>[2], map: Record<string, string>, skipped: Set<string>) {
  const out: { ex: string; target: string }[] = [];
  for (const r of mapRows(share, names, choices, all, skipped)) {
    const creates = r.vn !== null && !map[r.key] && !sameAs(r);
    if (creates && r.target.variations.some((v) => v.name === null) && !out.some((x) => x.ex === r.ex)) out.push({ ex: r.ex, target: r.target.name });
  }
  return out;
}

/** Adds `existing_variation_name` to each such exercise's `same` resolution (adding one for an exact or alias match). */
function withExistingNames(resolutions: ImportResolution[], naming: { ex: string }[], names: Record<string, string>): ImportResolution[] {
  const out = [...resolutions];
  for (const { ex } of naming) {
    const existing = names[ex]?.trim();
    if (!existing) continue;
    const i = out.findIndex((r) => r.name === ex);
    if (i >= 0) out[i] = { ...out[i], existing_variation_name: existing };
    else out.push({ name: ex, action: "same", existing_variation_name: existing });
  }
  return out;
}

/** A matched exercise uses the variation with the same name, else creates it; a row can pick another one. */
function VariationMapping({
  share,
  names,
  choices,
  all,
  skipped,
  value,
  onChange,
  naming,
  existingNames,
  onExistingName,
}: {
  share: ShareFile;
  names: ImportName[];
  choices: Choices;
  all: Parameters<typeof resolved>[2];
  skipped: Set<string>;
  value: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
  naming: { ex: string; target: string }[];
  existingNames: Record<string, string>;
  onExistingName: (exercise: string, name: string) => void;
}) {
  const rows = mapRows(share, names, choices, all, skipped);
  if (rows.length === 0) return null;
  const text = (v: Target["variations"][number]) => v.shown_variation_name ?? v.display_name;
  return (
    <SectionCard title="Variations" description="A variation with the same name is used, or created. Change a row to use one of yours instead.">
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((r) => {
          const same = sameAs(r);
          const label = r.vn === null ? r.ex : `${r.ex} · ${r.vn}`;
          const nameIt = naming.some((x) => x.ex === r.ex) && r.vn !== null && !same && !value[r.key] && rows.find((x) => x.ex === r.ex && x.vn !== null && !sameAs(x) && !value[x.key]) === r;
          return (
            <li key={r.key} aria-label={label} className="flex flex-wrap items-center gap-3 rounded-lg border bg-background px-3 py-2">
              <span className="min-w-0 flex-1 font-medium">{label}</span>
              <Select
                value={value[r.key] ?? AUTO}
                onValueChange={(v) => {
                  const next = { ...value };
                  if (v === AUTO) delete next[r.key];
                  else next[r.key] = v;
                  onChange(next);
                }}
              >
                <SelectTrigger aria-label={`Variation for ${label}`} className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO}>{same ? `Your ${text(same)}` : "New variation"}</SelectItem>
                  {r.own.filter((v) => v !== same).map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {`Your ${text(v)}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!same && !value[r.key] && <Badge variant="planned">New</Badge>}
              {nameIt && (
                <Input
                  aria-label={`Name for ${r.target.name}'s current variation`}
                  placeholder={`Your ${r.target.name} has no variation name yet`}
                  maxLength={80}
                  className="w-64"
                  value={existingNames[r.ex] ?? ""}
                  onChange={(e) => onExistingName(r.ex, e.target.value)}
                />
              )}
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}

/**
 * Which exercises and variations to import (exercise and library shares).
 * Everything starts checked; an exercise with every variation unchecked is left out.
 */
function ChooseVariations({ share, skipped, onChange }: { share: ShareFile; skipped: Set<string>; onChange: (s: Set<string>) => void }) {
  const keysOf = (ex: ShareFile["exercises"][number]) => ex.variations.map((vn) => skipKey(ex.name, shareVariationName(share, ex, vn)));
  const all = share.exercises.flatMap(keysOf);
  const toggle = (keys: string[], on: boolean) => {
    const next = new Set(skipped);
    for (const k of keys) {
      if (on) next.delete(k);
      else next.add(k);
    }
    onChange(next);
  };
  const kept = all.length - skipped.size;
  return (
    <SectionCard
      title="Choose what to import"
      description={`${kept} of ${all.length} variation${all.length === 1 ? "" : "s"} selected. Uncheck what you don't want; an exercise with nothing checked is left out.`}
      action={
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => onChange(new Set())} disabled={skipped.size === 0}>
            Select all
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onChange(new Set(all))} disabled={kept === 0}>
            Select none
          </Button>
        </div>
      }
    >
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {share.exercises.map((ex) => {
          const keys = keysOf(ex);
          const on = keys.filter((k) => !skipped.has(k)).length;
          const named = ex.variations.length > 1 || shareVariationName(share, ex, ex.variations[0]!) !== null;
          return (
            <li key={ex.name} className="rounded-lg border bg-background px-3 py-2">
              <label className="flex min-h-11 items-center gap-3 font-medium">
                <Checkbox
                  aria-label={`Import ${ex.name}`}
                  checked={on === keys.length ? true : on === 0 ? false : "indeterminate"}
                  onCheckedChange={(v) => toggle(keys, v === true)}
                />
                {ex.name}
              </label>
              {named && (
                <ul className="m-0 flex list-none flex-col p-0 pl-8">
                  {ex.variations.map((vn, i) => {
                    const label = shareVariationName(share, ex, vn) ?? ex.name;
                    return (
                      <li key={keys[i]}>
                        <label className="flex min-h-11 items-center gap-3">
                          <Checkbox aria-label={`Import ${ex.name} · ${label}`} checked={!skipped.has(keys[i]!)} onCheckedChange={(v) => toggle([keys[i]!], v === true)} />
                          {label}
                          <span className="text-meta text-muted-foreground">{`${vn.variants.length} variant${vn.variants.length === 1 ? "" : "s"}`}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </SectionCard>
  );
}
