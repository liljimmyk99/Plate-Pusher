import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { errorMessage, unwrap, useExercisePage, useLibMutation, useMuscleGroups, type Exercise, type ExercisePageData, type Variation } from "@/api";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { ShareDialog } from "@/components/share/ShareDialog";
import { Page } from "../Page";
import { ExerciseDialog } from "./ExerciseDialog";
import { ExerciseOverview } from "./ExerciseOverview";
import { VariantDetail } from "./VariantDetail";
import { VariationDetailsDialog } from "./VariationDetailsDialog";
import { VariationVariants } from "./VariationVariants";
import { SectionLabel } from "@/components/SectionLabel";
import { exNotes, exTracking, pageVariants, primaryGroup } from "@/lib/m7shim";

/**
 * An exercise's page (use cases 2 and 16): how-to notes, the overview across
 * every variant, then every variant grouped by variation, each with its best
 * and trend. `/exercises/:id/variants/:variantId` opens a variant's
 * progression and history: under the variants on desktop, as its own view on
 * a phone.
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

function ExerciseView({ page, openId }: { page: ExercisePageData; openId?: string }) {
  const exercise = page.exercise;
  const groups = useMuscleGroups(true).data ?? [];
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sharing, setSharing] = useState(false);
  // `?variation=` (a search result) moves to that variation, archived or not.
  const [params] = useSearchParams();
  const linked = exercise.variations.find((v) => v.id === params.get("variation"));
  const { key: locationKey } = useLocation();
  const linkedKey = linked ? `${locationKey}:${linked.id}` : null;
  const [showArchived, setShowArchived] = useState(Boolean(linked?.archived));
  const [seenLink, setSeenLink] = useState(linkedKey);
  if (seenLink !== linkedKey) {
    setSeenLink(linkedKey);
    if (linked?.archived) setShowArchived(true);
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
  const primary = groups.find((g) => g.id === primaryGroup(exercise))?.name ?? "";
  const tracking = exTracking(exercise) === "duration" ? "duration" : "weight × reps";

  const archive = useLibMutation((api, archived: boolean) =>
    unwrap(api.POST(archived ? "/v1/exercises/{id}/archive" : "/v1/exercises/{id}/unarchive", { params: { path: { id: exercise.id } } })),
  );
  // Leave before the library refreshes (refetching the deleted exercise would 404 first).
  const remove = useLibMutation(async (api) => {
    await unwrap(api.DELETE("/v1/exercises/{id}", { params: { path: { id: exercise.id } } }));
    toast(`${exercise.name} deleted`);
    navigate("/exercises");
  });

  const variations = exercise.variations.filter((v) => showArchived || !v.archived);
  const open = openId ? pageVariants(page).find((v) => v.id === openId) : undefined;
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
  return (
    <Page
      title={exercise.name}
      eyebrow={primary}
      actions={
        <>
          <Button variant="outline" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button variant="outline" onClick={() => setSharing(true)}>
            Share…
          </Button>
          <Button variant="outline" onClick={() => archive.mutate(!exercise.archived)}>
            {exercise.archived ? "Unarchive" : "Archive"}
          </Button>
          <Button variant="ghost" onClick={() => setDeleting(true)}>
            Delete
          </Button>
        </>
      }
    >
      <nav aria-label="Breadcrumb" className={cn("-mt-4 text-sm", rest)}>
        <Link to="/exercises" className="text-link">
          Exercises
        </Link>
        <span className="text-muted-foreground">{` / ${primary} · ${tracking}`}</span>
        {exercise.archived && <Badge variant="archived" className="ml-2">Archived</Badge>}
      </nav>
      <ShareDialog kind="exercise" id={exercise.id} open={sharing} onOpenChange={setSharing} />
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

      <div className={cn("flex flex-col gap-6", rest)}>
        <HowTo exercise={exercise} />
        <ExerciseOverview page={page} />
      </div>

      <section aria-labelledby="variants-heading" className={cn("flex flex-col gap-4", rest)}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="variants-heading" className="m-0 font-heading text-xl font-semibold">
            Variants
          </h2>
          <label className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
            <Checkbox checked={showArchived} onCheckedChange={(c) => setShowArchived(c === true)} />
            Show archived
          </label>
        </div>
        <SectionLabel as="h3" className="m-0">Isolated</SectionLabel>
        {variations.map((v, i) => (
          <VariationGroup
            key={v.id}
            page={page}
            variation={v}
            first={i === 0}
            last={i === variations.length - 1}
            showArchived={showArchived}
            openId={openId}
          />
        ))}
        <AddVariation exercise={exercise} />
        <VariationVariants.Supersets page={page} showArchived={showArchived} openId={openId} />
      </section>
      {open && <VariantDetail key={open.id} page={page} variant={open} closeHref={`/exercises/${exercise.id}`} />}
    </Page>
  );
}

/** How to do it: the notes as a list, editable in place. */
function HowTo({ exercise }: { exercise: Exercise }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = useLibMutation((api, notes: string) =>
    // shortcut: M7 shim, replaced by #229 (notes per variation).
    unwrap(api.PATCH("/v1/variations/{id}", { params: { path: { id: exercise.variations[0].id } }, body: { notes: notes.trim() || null } })),
  );
  const lines = (exNotes(exercise) ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  return (
    <SectionCard
      title="How to do it"
      description="Shown under the exercise name while you log it. Applies to every variant."
      action={
        draft === null && (
          <Button variant="outline" onClick={() => setDraft(exNotes(exercise) ?? "")}>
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
          <Textarea aria-label="How-to notes, one cue per line" rows={4} value={draft} maxLength={4000} onChange={(e) => setDraft(e.target.value)} />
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
        <ul className="m-0 flex flex-col gap-1.5 pl-5 text-base leading-normal">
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

/** One variation: its name with Rename, Notes & groups, Move up/down and Archive, its own notes and groups, then its variants. */
function VariationGroup({
  page,
  variation,
  first,
  last,
  showArchived,
  openId,
}: {
  page: ExercisePageData;
  variation: Variation;
  first: boolean;
  last: boolean;
  showArchived: boolean;
  openId?: string;
}) {
  const exercise = page.exercise;
  const [name, setName] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const groups = useMuscleGroups(true).data ?? [];
  const groupNames = variation.extra_muscle_group_ids.map((id) => groups.find((g) => g.id === id)?.name).filter(Boolean);
  // shortcut: M7 shim, replaced by #229: the first variation's notes are the How to do it card.
  const noteLines = (variation.id === exercise.variations[0]?.id ? "" : (variation.notes ?? ""))
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const rename = useLibMutation((api, n: string) =>
    unwrap(api.PATCH("/v1/variations/{id}", { params: { path: { id: variation.id } }, body: { name: n } })),
  );
  const archive = useLibMutation((api, archived: boolean) =>
    unwrap(api.POST(archived ? "/v1/variations/{id}/archive" : "/v1/variations/{id}/unarchive", { params: { path: { id: variation.id } } })),
  );
  const move = useLibMutation((api, dir: -1 | 1) => {
    const ids = exercise.variations.map((v) => v.id);
    const i = ids.indexOf(variation.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    return unwrap(api.PUT("/v1/exercises/{id}/variations/order", { params: { path: { id: exercise.id } }, body: { ids } }));
  });
  return (
    <div
      id={`variation-${variation.id}`}
      tabIndex={-1}
      className="flex scroll-mt-4 flex-col gap-2 border-l-2 pl-3.5 focus:border-ring focus:outline-none"
      role="group"
      aria-label={`Variation ${variation.name}`}
    >
      {name !== null ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) rename.mutate(name.trim(), { onSuccess: () => setName(null) });
          }}
        >
          <Input aria-label={`New name for ${variation.name}`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="max-w-xs" autoFocus />
          <Button type="submit" size="sm" disabled={!name.trim() || rename.isPending}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setName(null)}>
            Cancel
          </Button>
          {rename.isError && <ErrorAlert>{errorMessage(rename.error)}</ErrorAlert>}
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-2 text-base font-semibold">{variation.name}</span>
          {variation.archived && <Badge variant="archived">Archived</Badge>}
          <Button size="sm" variant="ghost" onClick={() => setName(variation.name)} aria-label={`Rename ${variation.name}`}>
            Rename
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDetails(true)} aria-label={`Notes & groups for ${variation.name}`}>
            Notes & groups
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={`Move ${variation.name} up`} disabled={first || move.isPending} onClick={() => move.mutate(-1)}>
            <ArrowUp aria-hidden />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={`Move ${variation.name} down`} disabled={last || move.isPending} onClick={() => move.mutate(1)}>
            <ArrowDown aria-hidden />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => archive.mutate(!variation.archived)} aria-label={`${variation.archived ? "Unarchive" : "Archive"} ${variation.name}`}>
            {variation.archived ? "Unarchive" : "Archive"}
          </Button>
        </div>
      )}
      <VariationDetailsDialog exercise={exercise} variation={variation} open={details} onOpenChange={setDetails} />
      <p className="m-0 text-meta text-muted-foreground">
        {groupNames.length > 0 ? `Muscle groups: also ${groupNames.join(", ")}` : "Muscle groups: same as the exercise"}
      </p>
      {noteLines.length > 0 && (
        <ul aria-label={`Notes for ${variation.name}`} className="m-0 flex flex-col gap-1 pl-5 text-sm">
          {noteLines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      <VariationVariants page={page} variation={variation} showArchived={showArchived} openId={openId} />
    </div>
  );
}

function AddVariation({ exercise }: { exercise: Exercise }) {
  const [name, setName] = useState<string | null>(null);
  const add = useLibMutation((api, n: string) =>
    unwrap(api.POST("/v1/exercises/{id}/variations", { params: { path: { id: exercise.id } }, body: { name: n } })),
  );
  if (name === null)
    return (
      <Button variant="outline" className="self-start border-dashed" onClick={() => setName("")}>
        <Plus aria-hidden /> Add variation (e.g. Incline, Seated, Cable)
      </Button>
    );
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) add.mutate(name.trim(), { onSuccess: () => setName(null) });
      }}
    >
      <Input aria-label="New variation name" placeholder="e.g. Incline bench" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="max-w-xs" autoFocus />
      <Button type="submit" disabled={!name.trim() || add.isPending}>
        Add variation
      </Button>
      <Button type="button" variant="ghost" onClick={() => setName(null)}>
        Cancel
      </Button>
      {add.isError && <ErrorAlert>{errorMessage(add.error)}</ErrorAlert>}
    </form>
  );
}
