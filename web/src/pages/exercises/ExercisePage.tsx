import { ChevronDown, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import {
  errorMessage,
  unwrap,
  useExercisePage,
  useLibMutation,
  useMuscleGroups,
  type Exercise,
  type ExercisePageData,
  type PersonalRecord,
  type Variation,
} from "@/api";
import { PRList } from "@/components/analytics/PRList";
import { Sparkline } from "@/components/charts";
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
import { MoveMenuItems, SortableList, SortableRow } from "@/components/sortable/Sortable";
import { inOrder, useSavedOrder } from "@/components/sortable/order";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { monthDay } from "@/lib/analytics";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { formatPounds, formatWeight, LOAD_LABELS } from "@/lib/weight";
import { ShareDialog } from "@/components/share/ShareDialog";
import { Page } from "../Page";
import { ExerciseDialog } from "./ExerciseDialog";
import { ExerciseOverview } from "./ExerciseOverview";
import { MoveVariationDialog } from "./MoveVariationDialog";
import { VariantDetail } from "./VariantDetail";
import { VariationDetailsDialog } from "./VariationDetailsDialog";
import { AddVariationSheet } from "@/components/library/AddVariationSheet";
import { ArchiveVariationDialog } from "@/components/library/ArchiveVariationDialog";
import { VariationVariants } from "./VariationVariants";

type Row = ExercisePageData["variations"][number];

/**
 * An exercise's page (use cases 2 and 16): the header with its muscle groups, the overview, then
 * its variations. With several, each is a collapsible row (est. 1RM trend, best and PR in the row;
 * load, extra groups, how-to notes and variant cards inside). With one, its notes and variant cards
 * sit on the page with no variation heading. `/exercises/:id/variants/:variantId` opens a variant's
 * progression and history: under the page on desktop, as its own view on a phone.
 *
 * @returns The page.
 */
export function ExercisePage() {
  const { id, variantId } = useParams();
  const page = useExercisePage(id);
  if (page.isError)
    return (
      <Page title="Exercise">
        <LoadError message={errorMessage(page.error)} onRetry={() => void page.refetch()} />
      </Page>
    );
  if (!page.data)
    return (
      <Page title="Exercise">
        <LoadingSection label="exercise" />
      </Page>
    );
  return <ExerciseView page={page.data} openId={variantId} />;
}

/**
 * The page once its data has loaded.
 *
 * @param props - The page's data, and the id of the variant whose detail is open.
 * @returns The page.
 */
function ExerciseView({ page, openId }: { page: ExercisePageData; openId?: string }) {
  const exercise = page.exercise;
  const groups = useMuscleGroups(true).data ?? [];
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [moving, setMoving] = useState(false);
  const open = openId ? page.variations.flatMap((r) => r.variants).find((v) => v.id === openId) : undefined;
  // `?variation=` (a search result) moves to that variation, archived or not, and opens its row.
  const [params] = useSearchParams();
  const linked = exercise.variations.find((v) => v.id === params.get("variation"));
  const { key: locationKey } = useLocation();
  const linkedKey = linked ? `${locationKey}:${linked.id}` : null;
  const [showArchived, setShowArchived] = useState(Boolean(linked?.archived));
  const [openRows, setOpenRows] = useState(() => new Set([linked?.id ?? open?.variation_id ?? mostRecent(page.variations)].filter((x) => x !== undefined)));
  const [seenLink, setSeenLink] = useState(linkedKey);
  if (seenLink !== linkedKey) {
    setSeenLink(linkedKey);
    if (linked?.archived) setShowArchived(true);
    if (linked) setOpenRows((s) => new Set(s).add(linked.id));
  }
  const linkedId = linked?.id;
  useEffect(() => {
    if (!linkedId) return;
    // After the shell focuses the page heading on navigation, as below.
    const t = setTimeout(() => {
      const group = document.getElementById(`variation-${linkedId}`);
      group?.focus({ preventScroll: true });
      group?.scrollIntoView?.({ block: "start" });
    }, 0);
    return () => clearTimeout(t);
  }, [linkedId, locationKey]);

  const archive = useLibMutation((api, archived: boolean) =>
    unwrap(api.POST(archived ? "/v1/exercises/{id}/archive" : "/v1/exercises/{id}/unarchive", { params: { path: { id: exercise.id } } })),
  );
  // Leave before the library refreshes (refetching the deleted exercise would 404 first).
  const remove = useLibMutation(async (api) => {
    await unwrap(api.DELETE("/v1/exercises/{id}", { params: { path: { id: exercise.id } } }));
    toast(`${exercise.name} deleted`);
    navigate("/exercises");
  });

  const single = page.variations.length === 1 ? page.variations[0] : null;
  const rows = page.variations.filter((r) => showArchived || !r.variation.archived);
  const reorder = useLibMutation((api, ids: string[]) =>
    unwrap(api.PUT("/v1/exercises/{id}/variations/order", { params: { path: { id: exercise.id } }, body: { ids } })),
  );
  const { order, saving, move } = useSavedOrder(page.variations.map((r) => r.variation.id), (ids, settled) =>
    reorder.mutate(ids, { onSettled: settled, onError: (err) => toast.error(errorMessage(err)) }),
  );
  const shownIds = order.filter((id) => rows.some((r) => r.variation.id === id));
  const live = page.variations.filter((r) => !r.variation.archived);
  const variantCount = live.reduce((n, r) => n + r.variant_count, 0);
  const counts = [single ? null : plural(live.length, "variation"), plural(variantCount, "variant")].filter(Boolean).join(" · ");
  // Move to an opened variant's detail (desktop keeps the page above it). This
  // runs after the shell focuses the page heading on navigation, hence the timeout.
  const openedId = open?.id;
  useEffect(() => {
    if (!openedId) return;
    const t = setTimeout(() => {
      const heading = document.getElementById("variant-detail");
      if (!heading) return;
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
      heading.scrollIntoView?.({ block: "start" });
    }, 0);
    return () => clearTimeout(t);
  }, [openedId]);
  // On a phone an open variant is the whole view.
  const rest = open ? "max-lg:hidden" : undefined;
  /**
   * Opens a variation's row, or closes it.
   *
   * @param id - The variation's id.
   */
  const toggle = (id: string) =>
    setOpenRows((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <Page
      title={exercise.name}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" aria-label={`Edit ${exercise.name}`}>
              Edit <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setEditing(true)}>Edit exercise</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setSharing(true)}>Share…</DropdownMenuItem>
            {single && <DropdownMenuItem onSelect={() => setMoving(true)}>Move or merge…</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => archive.mutate(!exercise.archived)}>{exercise.archived ? "Unarchive" : "Archive"}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDeleting(true)}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <div className={cn("-mt-4 flex flex-col gap-3", rest)}>
        <nav aria-label="Breadcrumb" className="text-sm">
          <Link to="/exercises" className="text-link">
            Exercises
          </Link>
          {exercise.archived && <Badge variant="archived" className="ml-2">Archived</Badge>}
        </nav>
        <ul aria-label="Muscle groups" className="m-0 flex list-none flex-wrap items-center gap-2 p-0">
          {exercise.muscle_group_ids.map((id) => (
            <li key={id}>
              <GroupChip>{groups.find((g) => g.id === id)?.name ?? "…"}</GroupChip>
            </li>
          ))}
          {single && (
            <li>
              <Badge variant="outline" className="py-1 text-meta">{loadLabel(single.variation)}</Badge>
            </li>
          )}
          <li className="text-meta text-muted-foreground">{counts}</li>
        </ul>
      </div>
      <ShareDialog kind="exercise" id={exercise.id} open={sharing} onOpenChange={setSharing} />
      {single && <MoveVariationDialog exercise={exercise} variation={single.variation} open={moving} onOpenChange={setMoving} />}
      <ExerciseDialog open={editing} onOpenChange={setEditing} exercise={exercise} />
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Delete ${exercise.name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the exercise, its variations and its variants. Exercises used by a routine or with logged sets can only be archived.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() =>
                remove.mutate(undefined, { onError: (err) => toast.error(errorMessage(err)) })
              }
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className={rest}>
        <ExerciseOverview page={page} />
      </div>

      {single && (
        <div className={rest}>
          <HowTo exercise={exercise} variation={single.variation} />
        </div>
      )}

      <section aria-labelledby="variants-heading" className={cn("flex flex-col gap-4", rest)}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="variants-heading" className="m-0 font-heading text-xl font-semibold">
            {single ? "Variants" : "Variations"}
          </h2>
          <label className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
            <Checkbox checked={showArchived} onCheckedChange={(c) => setShowArchived(c === true)} />
            Show archived
          </label>
        </div>
        {single ? (
          <VariationVariants page={page} variation={single.variation} showArchived={showArchived} openId={openId} />
        ) : (
          <SortableList ids={shownIds} disabled={saving} onMove={move}>
            {inOrder(rows, order, (r) => r.variation.id).map((r) => (
              <VariationRow
                key={r.variation.id}
                page={page}
                row={r}
                open={openRows.has(r.variation.id)}
                onToggle={() => toggle(r.variation.id)}
                moves={{ ids: shownIds, onMove: move, disabled: saving }}
                showArchived={showArchived}
                openId={openId}
              />
            ))}
          </SortableList>
        )}
        <AddVariation exercise={exercise} />
        <VariationVariants.Supersets page={page} showArchived={showArchived} openId={openId} />
      </section>
      {open && <VariantDetail key={open.id} page={page} variant={open} closeHref={`/exercises/${exercise.id}`} />}
    </Page>
  );
}

/**
 * A count with its word: "1 variant", "3 variants".
 *
 * @param n - The count.
 * @param word - The word, in the singular.
 * @returns The text.
 */
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The row that starts open: the unarchived variation done most recently, else the first.
 *
 * @param rows - The page's variations.
 * @returns The variation's id, or undefined when all are archived.
 */
function mostRecent(rows: Row[]): string | undefined {
  const live = rows.filter((r) => !r.variation.archived);
  const done = live.filter((r) => r.last_done);
  const latest = done.reduce<Row | undefined>((best, r) => (!best || r.last_done! > best.last_done! ? r : best), undefined);
  return (latest ?? live[0])?.variation.id;
}

/**
 * "Weighted · weight × reps", "Assisted · duration".
 *
 * @param v - The variation.
 * @returns The label.
 */
const loadLabel = (v: Variation) => `${LOAD_LABELS[v.load]} · ${v.tracking === "duration" ? "duration" : "weight × reps"}`;

/**
 * A PR in the variation's own terms: "50 × 12", "BW + 35 × 8", "Assist 30 × 10", "186.66 est. 1RM".
 *
 * @param pr - The record.
 * @returns The text.
 */
function prShort(pr: PersonalRecord): string {
  if (pr.kind === "most_reps") return `${formatWeight(pr.weight ?? 0, pr.load)} × ${pr.value}`;
  if (pr.kind === "best_e1rm") return `${formatPounds(pr.value)} est. 1RM`;
  return formatWeight(pr.value, pr.load);
}

/**
 * A muscle group chip (orange outline); the header's are the exercise's, a row's are its extras.
 *
 * @param props - The group's name, as `children`.
 * @returns The chip.
 */
function GroupChip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-full border border-primary/50 bg-primary/10 px-3 py-1 text-meta font-semibold text-foreground">{children}</span>;
}

/**
 * How to do it: a variation's notes as a list, editable in place.
 *
 * @param props - The variation and its exercise.
 * @returns The section.
 */
function HowTo({ exercise, variation }: { exercise: Exercise; variation: Variation }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = useLibMutation((api, notes: string) =>
    unwrap(api.PATCH("/v1/variations/{id}", { params: { path: { id: variation.id } }, body: { notes: notes.trim() || null } })),
  );
  const lines = (variation.notes ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const name = variation.name ?? exercise.name;
  return (
    <SectionCard
      title="How to do it"
      description="Shown under the name while you log it."
      action={
        draft === null && (
          <Button variant="outline" onClick={() => setDraft(variation.notes ?? "")} aria-label={`Edit notes for ${name}`}>
            Edit notes
          </Button>
        )
      }
    >
      {draft !== null ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(draft, { onSuccess: () => setDraft(null) });
          }}
        >
          {save.isError && <ErrorAlert>{errorMessage(save.error)}</ErrorAlert>}
          <Textarea aria-label={`How-to notes for ${name}, one cue per line`} rows={4} value={draft} maxLength={4000} onChange={(e) => setDraft(e.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" disabled={save.isPending}>
              Save notes
            </Button>
            <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : lines.length > 0 ? (
        <ul aria-label={`Notes for ${name}`} className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-base marker:text-muted-foreground leading-normal">
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-sm text-muted-foreground">No notes yet. Add the cues you want to see while you lift.</p>
      )}
    </SectionCard>
  );
}

/**
 * One variation as a collapsible row: name, variant count, last done, est. 1RM sparkline, best est.
 * 1RM and a PR. Open, it shows load and tracking, extra muscle groups, How to do it, its variant
 * cards and its PRs, with an Edit menu (rename, load and tracking, muscle groups, reorder, move or
 * merge, archive).
 *
 * @param props - The page's data, the row, whether it is open, and what its menu can do.
 * @returns The row.
 */
function VariationRow({
  page,
  row,
  open,
  onToggle,
  moves,
  showArchived,
  openId,
}: {
  page: ExercisePageData;
  row: Row;
  open: boolean;
  onToggle: () => void;
  /** The rows on screen, in order, and how to move one. */
  moves: { ids: string[]; onMove: (id: string, overId: string) => void; disabled: boolean };
  showArchived: boolean;
  openId?: string;
}) {
  const { exercise } = page;
  const { variation } = row;
  const name = variation.name ?? exercise.name;
  const [renaming, setRenaming] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const groups = useMuscleGroups(true).data ?? [];
  const rename = useLibMutation((api, n: string) =>
    unwrap(api.PATCH("/v1/variations/{id}", { params: { path: { id: variation.id } }, body: { name: n } })),
  );
  const [archiving, setArchiving] = useState(false);
  const [moving, setMoving] = useState(false);
  const unarchive = useLibMutation((api) => unwrap(api.POST("/v1/variations/{id}/unarchive", { params: { path: { id: variation.id } } })));
  const done = Boolean(row.last_done);
  const noE1rm = variation.load === "assisted" || variation.tracking === "duration";
  const pr = row.prs.find((p) => p.kind === "most_reps") ?? row.prs[0];
  const bodyId = `variation-body-${variation.id}`;
  const sub = [
    `${LOAD_LABELS[variation.load]}${variation.load === "assisted" ? " · lower is better" : ""}`,
    done ? plural(row.variant_count, "variant") : plural(row.variant_count, "planned variant"),
    done && `last done ${monthDay(row.last_done!)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <SortableRow id={variation.id} name={name} as="div">
      {(handle) => (
        <div
          id={`variation-${variation.id}`}
          tabIndex={-1}
          role="group"
          aria-label={`Variation ${name}`}
          className={cn(
            "scroll-mt-4 overflow-hidden rounded-xl border bg-card focus:ring-[3px] focus:ring-ring/35 focus:outline-none",
            !done && "border-dashed border-planned-border bg-transparent",
            open && "border-primary/50",
            variation.archived && "opacity-70",
          )}
        >
          <div className="flex items-center">
            {handle}
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={onToggle}
              className="flex min-h-17 min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2 py-2.5 pr-4 pl-1 text-left hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 max-sm:basis-[calc(100%-2rem)] sm:min-w-48">
                <span className="flex items-center gap-2 font-heading text-lg font-semibold">
                  {name}
                  {variation.archived && <Badge variant="archived">Archived</Badge>}
                </span>
                <span className="text-xs text-muted-foreground">{sub}</span>
              </span>
              {!done ? (
                <Badge variant="planned" className="max-sm:order-1">No history yet</Badge>
              ) : (
                // On a phone the numbers are a second line, under the name and arrow.
                <span className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:order-1 max-sm:w-full">
                  {row.e1rm_series.length > 0 && (
                    <Sparkline values={row.e1rm_series.map((p) => p.e1rm)} label="Est. 1RM" formatValue={formatPounds} width={120} />
                  )}
                  <span className="flex flex-col sm:w-28 sm:items-end">
                    <span className="font-heading text-lg font-semibold text-primary tabular-nums">
                      {noE1rm || row.best_e1rm === null ? "—" : formatPounds(row.best_e1rm)}
                    </span>
                    <span className="text-xs text-muted-foreground">{noE1rm ? "no 1RM" : "est. 1RM"}</span>
                  </span>
                  <span className="text-meta tabular-nums max-sm:ml-auto sm:w-32">{pr ? `PR ${prShort(pr)}` : ""}</span>
                </span>
              )}
              <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
            </button>
          </div>
          <VariationDetailsDialog exercise={exercise} variation={variation} open={details} onOpenChange={setDetails} />
          <MoveVariationDialog exercise={exercise} variation={variation} open={moving} onOpenChange={setMoving} />
          <ArchiveVariationDialog exercise={exercise} variation={variation} open={archiving} onOpenChange={setArchiving} />
          {open && (
            <div id={bodyId} className="flex flex-col gap-3 border-t px-4 pt-3 pb-4">
              {renaming !== null && (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (renaming.trim()) rename.mutate(renaming.trim(), { onSuccess: () => setRenaming(null) });
                  }}
                >
                  <Input aria-label={`New name for ${name}`} value={renaming} maxLength={80} onChange={(e) => setRenaming(e.target.value)} className="max-w-xs" autoFocus />
                  <Button type="submit" size="sm" disabled={!renaming.trim() || rename.isPending}>
                    Save
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(null)}>
                    Cancel
                  </Button>
                  {rename.isError && <ErrorAlert>{errorMessage(rename.error)}</ErrorAlert>}
                </form>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="py-1 text-meta">{loadLabel(variation)}</Badge>
                <span className="ml-1 text-meta text-muted-foreground">Extra muscle groups</span>
                <ul aria-label={`Extra muscle groups for ${name}`} className="m-0 flex list-none flex-wrap gap-2 p-0">
                  {variation.extra_muscle_group_ids.map((id) => (
                    <li key={id}>
                      <GroupChip>{groups.find((g) => g.id === id)?.name ?? "…"}</GroupChip>
                    </li>
                  ))}
                </ul>
                <Button size="sm" variant="outline" className="rounded-full border-dashed" onClick={() => setDetails(true)}>
                  <Plus aria-hidden /> Add muscle group
                </Button>
                <span className="flex-1" />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" aria-label={`Edit ${name}`}>
                      Edit <ChevronDown aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setRenaming(name)}>Rename</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setDetails(true)}>Load and tracking</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setDetails(true)}>Muscle groups</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <MoveMenuItems {...moves} id={variation.id} />
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setMoving(true)}>Move or merge…</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => (variation.archived ? unarchive.mutate() : setArchiving(true))}>{variation.archived ? "Unarchive" : "Archive"}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <HowTo exercise={exercise} variation={variation} />
              <VariationVariants page={page} variation={variation} showArchived={showArchived} openId={openId} />
              {row.prs.length > 0 && <PRList prs={row.prs} label={`${name} PRs`} withinExercise />}
            </div>
          )}
        </div>
      )}
    </SortableRow>
  );
}

/**
 * The Add variation button and the sheet it opens.
 *
 * @param props - The exercise.
 * @returns The button and its sheet.
 */
function AddVariation({ exercise }: { exercise: Exercise }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="h-auto min-h-11 self-start border-dashed py-2 text-left whitespace-normal" onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Add variation (e.g. Incline, Seated, Cable)
      </Button>
      <AddVariationSheet exercise={exercise} open={open} onOpenChange={setOpen} />
    </>
  );
}
