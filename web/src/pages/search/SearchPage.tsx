import { Search } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { errorMessage } from "@/api";
import { SEARCH_MAX_LENGTH, useSearch, type SearchExercise, type SearchResults, type SearchWorkout } from "@/api/search";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { StatusLine } from "@/components/StatusLine";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { longDateLabel } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { Page } from "../Page";
import { useShortcutsEnabled } from "../../shortcuts/enabled";

/** How long typing rests before the search runs. */
const DEBOUNCE_MS = 250;

/**
 * Global search (use case 20). The text is kept in `?q=`.
 *
 * @returns The page.
 */
export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const q = (params.get("q") ?? "").slice(0, SEARCH_MAX_LENGTH).trim();
  const [text, setText] = useState(q);
  const inputRef = useRef<HTMLInputElement>(null);

  // Typing waits a moment before it changes the URL (and runs the search).
  useEffect(() => {
    const next = text.trim();
    if (next === q) return;
    const t = setTimeout(() => setParams(next ? { q: next } : {}, { replace: true }), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text, q, setParams]);

  // Back, forward or the Search link changes the URL's text.
  const [seenQ, setSeenQ] = useState(q);
  if (seenQ !== q) {
    setSeenQ(q);
    setText((t) => (t.trim() === q ? t : q));
  }

  // "/" from another screen lands here with the box focused.
  useEffect(() => {
    if ((location.state as { focus?: boolean } | null)?.focus) inputRef.current?.focus();
  }, [location.state, location.key]);

  const search = useSearch(q);
  const first = search.data?.pages[0];

  let body: ReactNode;
  if (!q) body = null;
  else if (first) {
    const workouts = search.data!.pages.flatMap((p) => p.workouts);
    // The newest page's total: it may have moved since the first was fetched.
    const total = search.data!.pages.at(-1)!.workout_total;
    body = (
      <Results q={q} first={first} workouts={workouts} total={total}>
        {search.isFetchNextPageError ? (
          <LoadError
            className="mx-5"
            message={`Couldn’t load more. ${errorMessage(search.error)}`}
            onRetry={() => void search.fetchNextPage()}
          />
        ) : (
          search.hasNextPage && (
            <Button
              type="button"
              variant="outline"
              className="self-center"
              disabled={search.isFetchingNextPage}
              onClick={() => void search.fetchNextPage()}
            >
              {search.isFetchingNextPage ? "Loading…" : "Load more"}
            </Button>
          )
        )}
      </Results>
    );
  } else if (search.isError)
    body = <LoadError message={`Couldn’t search. ${errorMessage(search.error)}`} onRetry={() => void search.refetch()} />;
  else body = <LoadingSection label="results" />;

  return (
    <Page title="Search">
      <form role="search" className="relative" onSubmit={(e) => e.preventDefault()}>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id="search-q"
          ref={inputRef}
          type="search"
          aria-label="Search exercises, routines and workouts"
          placeholder="Search exercises, routines and workouts"
          className="pl-9"
          maxLength={SEARCH_MAX_LENGTH}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </form>
      <SearchHint />
      {body}
    </Page>
  );
}

/**
 * How matching works and the "/" key, with every shortcut a click away.
 *
 * @returns The hint.
 */
function SearchHint() {
  const singleKeys = useShortcutsEnabled();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 text-meta text-muted-foreground">
      <p className="m-0 py-2">
        Every word must match, in any case: “incline curl” finds Curl · Incline bench.
        {/* No keyboard to speak of on a phone. */}
        {singleKeys && (
          <span className="max-md:hidden">
            {" "}
            Press <Kbd>/</Kbd> to jump here.
          </span>
        )}
      </p>
      <ShortcutsPopover />
    </div>
  );
}

/**
 * Every app-wide shortcut (the handlers are in src/shortcuts).
 *
 * @returns The button and its popover.
 */
function ShortcutsPopover() {
  const mod = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl";
  const singleKeys = useShortcutsEnabled();
  const shortcuts = [
    ...(singleKeys ? [{ label: "Search", keys: ["/"] }] : []),
    { label: "Settings", keys: [mod, ","] },
  ];
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="link" className="min-h-11 px-0 max-md:hidden">
          Keyboard shortcuts
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Keyboard shortcuts">
        <dl className="m-0 flex flex-col gap-2 text-sm">
          {shortcuts.map((s) => (
            <div key={s.label} className="flex items-center justify-between gap-4">
              <dt>{s.label}</dt>
              <dd className="m-0">
                <KbdGroup>
                  {s.keys.map((k) => (
                    <Kbd key={k}>{k}</Kbd>
                  ))}
                </KbdGroup>
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

/**
 * What was found: exercises, routines and workouts, each in its own section.
 *
 * @param props - The search text, the first page (which holds every exercise and routine), the
 *   workouts loaded so far, how many there are in all, and what goes below them.
 * @returns The sections, or a line saying nothing matches.
 */
function Results({
  q,
  first,
  workouts,
  total,
  children,
}: {
  q: string;
  first: SearchResults;
  workouts: SearchWorkout[];
  total: number;
  /** Below the workouts: Load more. */
  children: ReactNode;
}) {
  const { exercises, routines } = first;
  if (exercises.length === 0 && routines.length === 0 && total === 0)
    return <StatusLine>{`Nothing matches “${q}”.`}</StatusLine>;
  return (
    <>
      <p role="status" className="sr-only">
        {`${exercises.length} exercises, ${routines.length} routines, ${total} workouts found`}
      </p>
      <Section title="Exercises" count={exercises.length}>
        {exercises.map((e) => (
          <ExerciseResult key={e.id} exercise={e} />
        ))}
      </Section>
      <Section title="Routines" count={routines.length}>
        {routines.map((r) => (
          <li key={r.id}>
            <ResultLink to={`/routines/${r.id}`} title={r.name} detail={r.group_name} includes={r.matched_in} />
          </li>
        ))}
      </Section>
      <Section title="Workouts" count={total} after={children}>
        {workouts.map((w) => (
          <li key={w.id}>
            <ResultLink
              to={`/history/${w.id}`}
              title={w.routine_name ?? "Empty workout"}
              detail={longDateLabel(w.date)}
              includes={w.matched_in}
            />
          </li>
        ))}
      </Section>
    </>
  );
}

/**
 * One kind of result, with its count.
 *
 * @param props - The title, the count, the rows as `children`, and what goes `after` them.
 * @returns The section.
 */
function Section({ title, count, children, after }: { title: string; count: number; children: ReactNode; after?: ReactNode }) {
  return (
    <SectionCard title={`${title} (${count})`} flush>
      {count === 0 ? (
        <StatusLine inset live={false}>{`No matching ${title.toLowerCase()}.`}</StatusLine>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y p-0">{children}</ul>
      )}
      {after}
    </SectionCard>
  );
}

const row =
  "flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2 text-inherit no-underline outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset";

/**
 * One result as a link.
 *
 * @param props - Where it goes, its title and detail, what it includes when found through its
 *   contents, and whether it is archived.
 * @returns The link.
 */
function ResultLink({
  to,
  title,
  detail,
  includes,
  archived = false,
  className,
}: {
  to: string;
  title: string;
  detail?: string | null;
  includes?: string | null;
  archived?: boolean;
  className?: string;
}) {
  return (
    <Link to={to} className={cn(row, className)}>
      <span className="min-w-0 font-semibold break-words">{title}</span>
      {archived && <Badge variant="archived">Archived</Badge>}
      {detail && <span className="text-meta text-muted-foreground">{detail}</span>}
      {includes && <span className="basis-full text-meta break-words text-muted-foreground">{`Includes ${includes}`}</span>}
    </Link>
  );
}

/**
 * An exercise, with its matching variations under it.
 *
 * @param props - The exercise.
 * @returns The list item.
 */
function ExerciseResult({ exercise }: { exercise: SearchExercise }) {
  return (
    <li>
      <ResultLink to={`/exercises/${exercise.id}`} title={exercise.name} archived={exercise.archived} />
      {exercise.matched_variations.length > 0 && (
        <ul aria-label={`Variations of ${exercise.name}`} className="m-0 list-none p-0">
          {exercise.matched_variations.map((v) => (
            <li key={v.id}>
              <ResultLink
                to={`/exercises/${exercise.id}?variation=${encodeURIComponent(v.id)}`}
                title={v.name ?? v.display_name}
                archived={v.archived}
                className="pl-10 text-sm"
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
