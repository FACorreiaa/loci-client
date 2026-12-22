// The trip picker behind "Add to trip": loaded the first time a picker opens,
// so a place card carries only the button, not the trips API.
import { createMemo, createSignal, For, Show } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import { fetchTrip, tripKeys, useAddStop, useTrips, type TripDay } from "~/lib/api/trips";
import type { POI } from "~/lib/api/types";
import { cheapestInsert, extraMinutes } from "~/lib/liveday/cheapest-insert";
import { positionOf } from "~/lib/liveday/estimate";

const byNewest = (a: string | undefined, b: string | undefined) =>
  (b ? Date.parse(b) : 0) - (a ? Date.parse(a) : 0);

export default function AddToTripPicker(props: {
  poi: POI;
  /** The place is on the trip: say so, and close the picker. */
  onAdded: (message: string) => void;
}) {
  // Own trips only. The picker is mounted only while open, and a place card
  // renders the button many times over, so nothing fetches on mount.
  const tripsQuery = useTrips({ includeMember: false });
  const addStop = useAddStop();
  const qc = useQueryClient();
  const [fetching, setFetching] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  // Kept trips first (newest save first), then drafts by last edit.
  const trips = createMemo(() =>
    (tripsQuery.data ?? [])
      .filter((trip) => !trip.owner)
      .sort((a, b) =>
        a.savedAt && b.savedAt
          ? byNewest(a.savedAt, b.savedAt)
          : a.savedAt || b.savedAt
            ? a.savedAt
              ? -1
              : 1
            : byNewest(a.updatedAt, b.updatedAt),
      ),
  );
  // Both selections are writable derived state: they default from the trips
  // list and keep whatever the selects wrote for as long as it is still valid.
  // The first trip, until one is picked.
  const [tripID, setTripID] = createSignal<string>((prev) => prev || (trips()[0]?.id ?? ""));
  const selectedTrip = () => trips().find((trip) => trip.id === tripID());
  // Where the place would go on a day, and what it would add to the walk.
  // From the list's copy: only for the labels, the add reads the trip fresh.
  const costOf = (day: TripDay) => cheapestInsert(day, props.poi);
  // The picked day, or a default once the pick is not one of the trip's days:
  // the first, or on a trip across cities the day the place costs least, so a
  // Lisbon place is not offered a Porto day first.
  const [dayID, setDayID] = createSignal<string>((prev = "") => {
    const trip = selectedTrip();
    if (!trip || trip.days.some((day) => day.id === prev)) return prev;
    if ((trip.cities?.length ?? 0) > 1) {
      let best: { id: string; seconds: number } | undefined;
      for (const day of trip.days) {
        const cost = costOf(day);
        if (cost && (!best || cost.seconds < best.seconds))
          best = { id: day.id, seconds: cost.seconds };
      }
      if (best) return best.id;
    }
    return trip.days[0]?.id ?? "";
  });
  const dayLabel = (day: TripDay) => {
    const cost = costOf(day);
    return cost
      ? `Day ${day.dayNumber} · adds ${extraMinutes(cost.seconds)} walk`
      : `Day ${day.dayNumber}`;
  };

  const add = async () => {
    const listed = selectedTrip();
    if (!listed || !dayID()) return;
    setError(null);
    // The trips list can be minutes old (and AddStop does not refresh it), so
    // its version is stale after any edit — including the previous add from
    // this very button. Read the trip fresh and send that version instead.
    setFetching(true);
    let trip;
    try {
      trip = await fetchTrip(listed.id);
    } catch {
      setError("We couldn't load that trip. Try again.");
      return;
    } finally {
      setFetching(false);
    }
    const day = trip.days.find((candidate) => candidate.id === dayID());
    if (!day) {
      setError("That day is no longer on the trip. Pick another.");
      void qc.invalidateQueries({ queryKey: tripKeys.list() });
      return;
    }
    // Worked out on the fresh copy: the list's may name a stop since removed.
    const at = cheapestInsert(day, props.poi);
    const after = at && day.stops.find((s) => s.id === at.afterStopId);
    const position = positionOf(props.poi);
    try {
      await addStop.mutate({
        tripId: trip.id,
        dayId: day.id,
        baseVersion: trip.version,
        afterStopId: after?.id,
        stop: {
          // Its own position too, so the pin and the estimate hold even when
          // the server's place store does not know this place.
          ...position,
          id: crypto.randomUUID(),
          poiId: props.poi.id,
          orderIndex: day.stops.length,
          name: props.poi.name,
          notes:
            props.poi.recommendation_rationale || props.poi.description_poi || "Added from Lugarly",
          recommendationTrace: props.poi.recommendation_trace,
        },
      });
      // The list carries each trip's days, stops and version; keep it in
      // step so the next add (or the /trips page) is not a version behind.
      void qc.invalidateQueries({ queryKey: tripKeys.list() });
      props.onAdded(
        after
          ? `Added to Day ${day.dayNumber}, after ${after.name}`
          : `Added to Day ${day.dayNumber}`,
      );
    } catch {
      setError("We couldn't add this place. Refresh the trip and try again.");
    }
  };

  return (
    <>
      <Show
        when={!tripsQuery.isLoading}
        fallback={<div class="mt-3 h-20 animate-pulse rounded-lg bg-muted" />}
      >
        <Show
          when={trips().length > 0}
          fallback={
            <div class="mt-3 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
              <p>Create a trip first, then bring this place along.</p>
              <a href="/trips" class="mt-2 inline-block font-medium text-primary hover:underline">
                Open trips
              </a>
            </div>
          }
        >
          <div class="mt-3 grid gap-2 sm:grid-cols-2">
            <label class="text-xs font-medium text-muted-foreground">
              Trip
              <select
                class="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground"
                value={tripID()}
                onChange={(event) => setTripID(event.currentTarget.value)}
              >
                <For each={trips()}>{(trip) => <option value={trip.id}>{trip.title}</option>}</For>
              </select>
            </label>
            <label class="text-xs font-medium text-muted-foreground">
              Day
              <select
                class="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground"
                value={dayID()}
                onChange={(event) => setDayID(event.currentTarget.value)}
              >
                <For each={selectedTrip()?.days ?? []}>
                  {(day) => <option value={day.id}>{dayLabel(day)}</option>}
                </For>
              </select>
            </label>
          </div>
          <button
            type="button"
            class="mt-3 w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-transform hover:opacity-90 active:scale-[0.99] disabled:opacity-50"
            disabled={!dayID() || addStop.isPending || fetching()}
            onClick={() => void add()}
          >
            {addStop.isPending || fetching() ? "Adding…" : "Add to this day"}
          </button>
        </Show>
      </Show>
      <Show when={error()}>
        <p class="mt-2 text-xs text-destructive" role="alert">
          {error()}
        </p>
      </Show>
    </>
  );
}
