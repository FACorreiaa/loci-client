import { createSignal, For, Show, Loading } from "solid-js";
import { useSearchParams } from "@solidjs/router";
import { useQueryClient } from "@tanstack/solid-query";
import { ArrowRight, CalendarDays, Compass, MapPin, Plus } from "~/ui/icons";
import {
  tripKeys,
  useCopyTrip,
  useRestoreDeletedTrip,
  useSetTripKept,
  useTrips,
  type Trip,
  type TripFilter,
} from "~/lib/api/trips";
import { useTripProgress } from "~/lib/api/entitlements";
import { cardProgressLine } from "~/lib/trips/progress";
import { useTripTracking } from "~/lib/api/trip-capability";
import { deleteTripWithUndo } from "~/lib/trips/delete-with-undo";
import { Button } from "~/ui/button";
import { cn } from "~/lib/utils";
import { lazyChunk } from "~/lib/lazyChunk";
import TripRowMenu from "~/components/trip/TripRowMenu";
import TripGlobe from "~/components/features/Globe/TripGlobe";
import { hasGlobeGeometry } from "~/lib/trips/globe";
import YearInReviewBanner from "~/components/recap/YearInReviewBanner";

// Opened on demand, so its dialog and form code load only when asked for.
const RenameTripDialog = lazyChunk(() => import("~/components/trip/RenameTripDialog"));

const CHIPS: { filter: TripFilter; label: string }[] = [
  { filter: "kept", label: "Kept" },
  { filter: "drafts", label: "Drafts" },
  { filter: "deleted", label: "Recently deleted" },
];

// A failed mutation is already logged by the query client; nothing else to do.
const ignore = () => {};

const asFilter = (v: unknown): TripFilter => (v === "drafts" || v === "deleted" ? v : "kept");

export default function TripsList() {
  const qc = useQueryClient();
  const tracking = useTripTracking();
  const progressOn = useTripProgress();
  const [params, setParams] = useSearchParams();
  const [renaming, setRenaming] = createSignal<string>();
  const setKept = useSetTripKept();
  const copy = useCopyTrip();
  const restore = useRestoreDeletedTrip();

  // Chips exist only on a server that tracks trips; otherwise the page and its
  // request are exactly what they were before.
  const chips = () => tracking() === "new";
  const filter = (): TripFilter | undefined => (chips() ? asFilter(params.filter) : undefined);
  const trips = useTrips({
    get includeMember() {
      return filter() !== "deleted";
    },
    get filter() {
      return filter();
    },
  });

  const refreshLists = () => void qc.invalidateQueries({ queryKey: tripKeys.list() });
  const restoreRow = (trip: Trip) => void restore.mutate(trip.id).then(refreshLists, ignore);

  return (
    <main class="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <section class="loci-hero mb-8">
        <div class="loci-hero__content grid gap-8 p-6 sm:p-9 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <p class="font-coord mb-3 text-[10px] uppercase tracking-[0.2em] text-hero-foreground/65">
              Expedition desk · {trips.data?.length || 0} routes
            </p>
            <h1 class="max-w-2xl text-4xl text-hero-foreground sm:text-5xl">
              Your adventures, made workable.
            </h1>
            <p class="mt-4 max-w-xl text-sm leading-6 text-hero-foreground/72 sm:text-base">
              Keep the places that feel right, move the rest, and leave with a day-by-day route you
              can actually follow.
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <a href="/calendar">
              <Button
                variant="outline"
                class="gap-2 border-hero-foreground/25 bg-transparent text-hero-foreground hover:bg-hero-foreground/10"
              >
                <CalendarDays class="h-4 w-4" />
                Calendar
              </Button>
            </a>
            <a href="/discover">
              <Button class="gap-2 border border-hero-foreground/25 bg-hero-foreground text-background hover:bg-hero-foreground/90">
                <Plus class="h-4 w-4" />
                Plan a new trip
              </Button>
            </a>
          </div>
        </div>
      </section>

      <YearInReviewBanner />

      <Show when={chips()}>
        <nav aria-label="Trip lists" class="mb-6 flex flex-wrap gap-2">
          <For each={CHIPS}>
            {(c) => (
              <button
                type="button"
                aria-pressed={filter() === c.filter ? "true" : "false"}
                onClick={() => setParams({ filter: c.filter === "kept" ? undefined : c.filter })}
                class={cn(
                  "rounded-full border px-4 py-1.5 text-sm font-semibold transition",
                  filter() === c.filter
                    ? "border-accent bg-accent text-accent-foreground"
                    : "border-border bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                {c.label}
              </button>
            )}
          </For>
        </nav>
      </Show>

      {/* Globe above the grid, not instead of it. The cards answer "which
          trip?"; the globe answers "how far apart are these actually?", which
          a flat card grid cannot express. */}
      <Show when={trips.data && hasGlobeGeometry(trips.data) && filter() !== "deleted"}>
        <section aria-labelledby="trips-globe-heading" class="mb-8">
          <h2 id="trips-globe-heading" class="sr-only">
            Your trips on a globe
          </h2>
          <TripGlobe trips={trips.data!} class="h-[380px]" />
        </section>
      </Show>

      <Show when={trips.isLoading}>
        <div class="grid gap-4 md:grid-cols-2">
          <For each={[1, 2, 3, 4]}>
            {() => <div class="h-44 animate-pulse rounded-xl border border-border bg-card" />}
          </For>
        </div>
      </Show>

      <Show when={trips.data && trips.data.length === 0 && filter() === "drafts"}>
        <p class="rounded-xl border border-dashed border-border bg-card/70 px-6 py-12 text-center text-sm text-muted-foreground">
          No drafts. Trips you have started but not kept show up here.
        </p>
      </Show>

      <Show when={trips.data && trips.data.length === 0 && filter() === "deleted"}>
        <p class="rounded-xl border border-dashed border-border bg-card/70 px-6 py-12 text-center text-sm text-muted-foreground">
          Nothing deleted recently.
        </p>
      </Show>

      <Show
        when={
          trips.data && trips.data.length === 0 && filter() !== "drafts" && filter() !== "deleted"
        }
      >
        <section class="rounded-xl border border-dashed border-border bg-card/70 px-6 py-16 text-center">
          <Compass class="mx-auto h-8 w-8 text-accent" />
          <h2 class="mt-5 text-2xl">No route pinned yet</h2>
          <p class="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Start with a city, a mood, or one place you refuse to miss. Lugarly will sketch the
            first route and you can make it yours.
          </p>
          <a href="/discover" class="mt-6 inline-block">
            <Button>Find your first stop</Button>
          </a>
        </section>
      </Show>

      <ul class="grid gap-4 md:grid-cols-2">
        <For each={trips.data}>
          {(trip, index) => (
            <li class="relative">
              <Show
                when={filter() !== "deleted"}
                fallback={
                  <div class="block min-h-52 overflow-hidden loci-card rounded-xl">
                    <CardBody trip={trip} index={index()}>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={restore.isPending}
                        onClick={() => restoreRow(trip)}
                      >
                        Restore
                      </Button>
                    </CardBody>
                  </div>
                }
              >
                <a
                  href={`/trips/${trip.id}`}
                  class="group block min-h-52 overflow-hidden loci-card-interactive rounded-xl"
                >
                  <CardBody
                    trip={trip}
                    index={index()}
                    menu={chips() && !trip.owner}
                    progress={progressOn() ? cardProgressLine(trip, new Date()) : undefined}
                  >
                    <span class="grid h-9 w-9 place-items-center rounded-full border border-border transition group-hover:border-accent group-hover:bg-accent group-hover:text-accent-foreground">
                      <ArrowRight class="h-4 w-4" />
                    </span>
                  </CardBody>
                </a>
                {/* A sibling of the link, not inside it: a menu in an anchor
                    would navigate on every click. Member rows get none; every
                    action is owner-only. */}
                <Show when={chips() && !trip.owner}>
                  <div class="absolute right-3 top-14">
                    <TripRowMenu
                      trip={trip}
                      onRename={() => setRenaming(trip.id)}
                      onDuplicate={() => void copy.mutate({ tripId: trip.id }).catch(ignore)}
                      onDelete={() => void deleteTripWithUndo(qc, trip).catch(ignore)}
                      onToggleKept={() =>
                        void setKept.mutate({ tripId: trip.id, kept: !trip.savedAt }).catch(ignore)
                      }
                    />
                  </div>
                </Show>
              </Show>
            </li>
          )}
        </For>
      </ul>

      <Show when={filter() === "deleted"}>
        <p class="mt-6 text-center text-sm text-muted-foreground">
          Deleted trips are removed after 30 days.
        </p>
      </Show>

      {/* The trip comes from the list on every render, so a retry after a
          conflict sends the refetched version, not the one first clicked. */}
      <Show when={trips.data?.find((t) => t.id === renaming())}>
        {(t) => (
          <Loading>
            <RenameTripDialog trip={t()} open onClose={() => setRenaming(undefined)} />
          </Loading>
        )}
      </Show>
    </main>
  );
}

function CardBody(props: {
  trip: Trip;
  index: number;
  /** The row has a menu at the top right; only then does the header make room for it. */
  menu?: boolean;
  /** "7 of 12 seen", under the city; none when trip progress is off or nothing was ticked. */
  progress?: string;
  /** The control at the bottom right: the arrow on a link, Restore on a deleted row. */
  children: unknown;
}) {
  return (
    <div class="flex h-full flex-col p-6">
      <div class={cn("flex items-start justify-between gap-4", props.menu && "pr-10")}>
        <span class="font-coord text-[10px] uppercase tracking-[0.18em] text-accent">
          Route {String(props.index + 1).padStart(2, "0")}
        </span>
        <span class="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">
          {props.trip.days.length} day{props.trip.days.length === 1 ? "" : "s"}
        </span>
      </div>
      <h2 class="mt-7 text-2xl leading-tight">{props.trip.title}</h2>
      <div class="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
        <MapPin class="h-4 w-4 text-accent" />
        {props.trip.cityName || "Open route"}
      </div>
      <Show when={props.progress}>
        <p class="mt-2 font-coord text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
          {props.progress}
        </p>
      </Show>
      <Show when={props.trip.owner}>
        {(o) => <p class="mt-2 text-sm text-muted-foreground">Planning with {o().displayName}</p>}
      </Show>
      <div class="mt-auto flex items-end justify-between gap-4 pt-8">
        <span class="flex items-center gap-2 font-coord text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
          <CalendarDays class="h-3.5 w-3.5" />
          Updated {new Date(props.trip.updatedAt).toLocaleDateString()}
        </span>
        {props.children as never}
      </div>
    </div>
  );
}
