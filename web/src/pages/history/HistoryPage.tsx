import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { errorMessage, useHistory, useRoutines, type HistoryFilter, type WeekProgress, type WorkoutListItem } from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useIsMobile } from "@/hooks/use-mobile";
import { dayOfMonth, dowLabel, durationLabel, weekLabel } from "@/lib/dates";
import { goalProgress } from "@/lib/goal";
import { cn } from "@/lib/utils";
import { Page } from "../Page";
import { WorkoutDetail } from "./WorkoutDetail";
import { SectionLabel } from "@/components/SectionLabel";
import { StackedLabel } from "@/components/FormField";

const ALL = "__all__";

/**
 * The date range and routine filters, with Clear once one is set.
 *
 * @param props - The filter and `onChange`.
 * @returns The controls.
 */
function Filters({ filter, onChange }: { filter: HistoryFilter; onChange: (f: HistoryFilter) => void }) {
  const routines = useRoutines().data ?? [];
  const id = useId();
  return (
    <div role="group" aria-label="Filters" className="flex flex-wrap items-end gap-3">
      <StackedLabel>
        From
        <Input type="date" className="w-40" value={filter.from ?? ""} onChange={(e) => onChange({ ...filter, from: e.target.value || undefined })} />
      </StackedLabel>
      <StackedLabel>
        To
        <Input type="date" className="w-40" value={filter.to ?? ""} onChange={(e) => onChange({ ...filter, to: e.target.value || undefined })} />
      </StackedLabel>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>
          Routine
        </Label>
        <Select value={filter.routineId ?? ALL} onValueChange={(v) => onChange({ ...filter, routineId: v === ALL ? undefined : v })}>
          <SelectTrigger id={id} className="w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All workouts</SelectItem>
            <SelectItem value="none">Empty workouts</SelectItem>
            {routines.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {(filter.from || filter.to || filter.routineId) && (
        <Button variant="ghost" onClick={() => onChange({})}>
          Clear filters
        </Button>
      )}
    </div>
  );
}

/**
 * One workout in the list. It is a real link, so it can open in a new tab; `onSelect` takes over a
 * plain click.
 *
 * @param props - The workout, its link, whether it is selected, and `onSelect` on a wide screen.
 * @returns The row.
 */
function Row({ w, selected, href, onSelect }: { w: WorkoutListItem; selected: boolean; href: string; onSelect?: () => void }) {
  const name = w.routine_name ?? "Empty workout";
  const meta = [
    durationLabel(w.started_at, w.finished_at),
    `${w.set_count} ${w.set_count === 1 ? "set" : "sets"}`,
    w.pr_count > 0 && `${w.pr_count} ${w.pr_count === 1 ? "PR" : "PRs"}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li>
      <Link
        to={href}
        onClick={(e) => {
          if (onSelect) {
            e.preventDefault();
            onSelect();
          }
        }}
        aria-current={selected ? "true" : undefined}
        aria-label={`${dowLabel(w.date)} ${dayOfMonth(w.date)}, ${name}, ${meta}`}
        className={cn(
          "flex min-h-16 items-center gap-3 rounded-xl border bg-card px-3 py-2 text-foreground no-underline",
          selected && "border-primary",
        )}
      >
        <span className="flex w-10 flex-col items-center">
          <span className="text-xs font-semibold text-muted-foreground">{dowLabel(w.date)}</span>{" "}
          <span className="font-heading text-xl font-semibold tabular-nums">{dayOfMonth(w.date)}</span>
        </span>{" "}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-base font-semibold">{name}</span>{" "}
          <span className="text-meta text-muted-foreground tabular-nums">{meta}</span>
        </span>
        <ChevronRight aria-hidden className="text-muted-foreground" />
      </Link>
    </li>
  );
}

/**
 * History (use case 10): finished workouts by week (Monday to Sunday), each week with its goal
 * progress, filtered by date range and routine ("Empty workouts" too), paged with "Load older
 * workouts". On desktop the selected workout shows beside the list; on a phone each row opens it.
 *
 * @returns The page.
 */
export function HistoryPage() {
  const [filter, setFilter] = useState<HistoryFilter>({});
  const [params, setParams] = useSearchParams();
  const selected = params.get("selected");
  const mobile = useIsMobile();
  const history = useHistory(filter);
  const pages = history.data?.pages ?? [];
  const items = pages.flatMap((p) => p.items);
  const weeks = new Map<string, WeekProgress>();
  for (const p of pages) for (const w of p.weeks) weeks.set(w.week_start, w);
  const byWeek = [...new Set(items.map((i) => i.week_start))];

  const list = history.isError ? (
    <LoadError message={errorMessage(history.error)} onRetry={() => void history.refetch()} />
  ) : history.isPending ? (
    <LoadingSection label="history" />
  ) : items.length === 0 ? (
    <p className="m-0 text-muted-foreground">
      {filter.from || filter.to || filter.routineId ? "No workouts match these filters." : "No workouts yet. Finished workouts show here, by week."}
      {!filter.from && !filter.to && !filter.routineId && (
        <>
          {" "}
          <Link to="/">Start one from Today.</Link>
        </>
      )}
    </p>
  ) : (
    <div className="flex flex-col gap-4">
      {byWeek.map((ws) => {
        const wk = weeks.get(ws);
        const label = wk ? weekLabel(wk.week_start, wk.week_end) : ws;
        return (
          <section key={ws} aria-label={label} className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <SectionLabel as="h2" className="m-0">{label}</SectionLabel>
              {wk && (
                <span className={cn("text-xs font-semibold tabular-nums", wk.workouts >= wk.goal ? "text-info" : "text-primary")}>
                  {goalProgress(wk)}
                </span>
              )}
            </div>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {items
                .filter((i) => i.week_start === ws)
                .map((w) => (
                  <Row
                    key={w.id}
                    w={w}
                    selected={!mobile && selected === w.id}
                    href={`/history/${w.id}`}
                    onSelect={mobile ? undefined : () => setParams({ selected: w.id })}
                  />
                ))}
            </ul>
          </section>
        );
      })}
      {history.hasNextPage && (
        <Button variant="outline" disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
          Load older workouts
        </Button>
      )}
    </div>
  );

  return (
    <Page title="History">
      <Filters filter={filter} onChange={setFilter} />
      {mobile || !selected ? (
        list
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          {list}
          <SectionCard title="Workout" className="lg:sticky lg:top-4">
            <WorkoutDetail key={selected} id={selected} onDeleted={() => setParams({})} />
          </SectionCard>
        </div>
      )}
    </Page>
  );
}

/**
 * A workout from History on its own page (phone, or a shared link).
 *
 * @returns The page.
 */
export function HistoryDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  return (
    <Page title="Workout" eyebrow="History">
      <Link to="/history">‹ All workouts</Link>
      <WorkoutDetail id={id} onDeleted={() => void navigate("/history")} />
    </Page>
  );
}
