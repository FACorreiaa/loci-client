import { createSignal, For, Loading, untrack } from "solid-js";
import { lazyChunk } from "~/lib/lazyChunk";
import { useSearchParams } from "@solidjs/router";
import type { Trip, TripStop } from "@/lib/api/trips";
import type { AddInput } from "@/lib/liveday/reorder-queue";
import { distanceKm } from "@/lib/itinerary/geo";
import type { DayPlace } from "@/lib/liveday/day-places";
import type { OrderAnswer, OrderRequest } from "@/lib/liveday/stop-order";
import type { LiveDayAccess, LiveDayApi } from "../types";
import { barcelonaTrip, PREVIEW_DAY_ID, searchPreviewPlaces } from "./fixture";

/**
 * The live day on fixture data, for looking at it without a server.
 *
 * Saves are faked in memory. URL parameters set the scene so a screenshot can
 * be taken again: `access` (owner | read_only | signed_out), `state` (done |
 * empty | nopos | loading), `offline=1`, `day`, `oldserver=1` (no lock, no
 * Best order).
 */

// Loaded the way a real page will load it: the screen is its own chunk.
const LiveDay = lazyChunk(() => import("../LiveDay"));

class PreviewConflict extends Error {}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const reindex = (trip: Trip, dayOrders: Record<string, string[]>): Trip => {
  const all = new Map(trip.days.flatMap((d) => d.stops.map((s) => [s.id, s] as const)));
  return {
    ...trip,
    version: trip.version + 1n,
    days: trip.days.map((d) => ({
      ...d,
      stops: (dayOrders[d.id] ?? d.stops.map((s) => s.id)).flatMap((id, orderIndex) => {
        const s = all.get(id);
        return s ? [{ ...s, orderIndex }] : [];
      }),
    })),
  };
};

/**
 * The server's Best order, in small: every order of the stops free to move
 * (fine for a preview's handful), the shortest kept when it saves at least
 * 25 m and 1 %, as the real one does.
 */
function previewOrder(req: OrderRequest): OrderAnswer {
  const free = req.points.flatMap((p, i) => (p.position && !p.fixed ? [i] : []));
  const length = (ids: string[]) => {
    let from = req.origin;
    let meters = 0;
    for (const id of ids) {
      const at = req.points.find((p) => p.id === id)?.position;
      if (!at) continue;
      if (from) meters += distanceKm(from, at) * 1000;
      from = at;
    }
    return meters;
  };
  const asked = req.points.map((p) => p.id);
  const permute = (xs: number[]): number[][] =>
    xs.length <= 1
      ? [xs]
      : xs.flatMap((x, i) =>
          permute([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]),
        );
  let best = asked;
  for (const order of free.length <= 7 ? permute(free) : []) {
    const ids = [...asked];
    free.forEach((slot, k) => (ids[slot] = asked[order[k]]));
    if (length(ids) < length(best)) best = ids;
  }
  const before = length(asked);
  const after = length(best);
  const worth = before - after >= 25 && before - after >= before * 0.01;
  return {
    orderedIds: worth ? best : asked,
    beforeMeters: before,
    afterMeters: worth ? after : before,
  };
}

const ordersOf = (trip: Trip) =>
  Object.fromEntries(trip.days.map((d) => [d.id, d.stops.map((s) => s.id)]));

function seed(state: string | undefined): Trip {
  const trip = barcelonaTrip();
  const first = trip.days[0];
  if (state === "done") {
    first.stops = first.stops.map((s, i) => ({ ...s, mark: i === 3 ? "skipped" : "done" }));
  } else if (state === "empty") {
    first.stops = [];
  } else if (state === "nopos") {
    first.stops = first.stops.map((s) => ({ ...s, latitude: undefined, longitude: undefined }));
    trip.stays = [];
  }
  return trip;
}

/** As the server does: right after `afterStopId` when it is on the day, else at the end. */
const withAdded = (stops: TripStop[], input: AddInput, version: bigint): TripStop[] => {
  const sorted = [...stops].sort((a, b) => a.orderIndex - b.orderIndex);
  const after = input.afterStopId ? sorted.findIndex((s) => s.id === input.afterStopId) : -1;
  const added: TripStop = {
    id: `added-${version}`,
    poiId: input.stop.poiId ?? "",
    orderIndex: 0,
    notes: "",
    ...input.stop,
  };
  const at = after < 0 ? sorted.length : after + 1;
  return [...sorted.slice(0, at), added, ...sorted.slice(at)].map((s, i) => ({
    ...s,
    orderIndex: i,
  }));
};

/** What the preview's search "found" besides the plan. */
const PREVIEW_PLACES: DayPlace[] = [
  {
    id: "r1",
    name: "Café Zurich",
    kind: "food",
    position: { latitude: 41.3858, longitude: 2.1699 },
  },
  { id: "r2", name: "Bar Mut", kind: "food", position: { latitude: 41.3965, longitude: 2.1606 } },
  {
    id: "s1",
    name: "Palau Güell",
    kind: "sight",
    position: { latitude: 41.3789, longitude: 2.1741 },
  },
  {
    id: "s2",
    name: "Casa Batlló",
    kind: "sight",
    position: { latitude: 41.3916, longitude: 2.1649 },
  },
  {
    id: "h1",
    name: "Hotel Casa Fuster",
    kind: "hotel",
    position: { latitude: 41.398, longitude: 2.157 },
  },
];

export default function LiveDayPreview() {
  const [params] = useSearchParams();
  // The address only seeds the page: read it once, on purpose.
  const seedOf = untrack(() => ({
    state: one(params.state),
    day: one(params.day),
    access: one(params.access) as LiveDayAccess | undefined,
    offline: one(params.offline) === "1",
    oldServer: one(params.oldserver) === "1",
    // `bare=1` leaves the preview's own strip out, for screenshots of the screen alone.
    bare: one(params.bare) === "1",
  }));
  const state = seedOf.state;

  const initial = seed(state);
  const [trip, setTrip] = createSignal<Trip>(initial);
  const [dayId, setDayId] = createSignal(seedOf.day ?? PREVIEW_DAY_ID);
  const [access, setAccess] = createSignal<LiveDayAccess>(seedOf.access ?? "owner");
  const [offline, setOffline] = createSignal(seedOf.offline);
  const [conflictNext, setConflictNext] = createSignal(false);
  const [log, setLog] = createSignal("No saves yet.");

  // The pretend server. `trip` above is the host's copy of what it last sent.
  let server = initial;

  const save = async (what: string, change: (t: Trip) => Trip, baseVersion: bigint) => {
    await wait(450);
    if (conflictNext()) {
      setConflictNext(false);
      // Someone else reversed the first day meanwhile.
      const orders = ordersOf(server);
      const firstId = server.days[0].id;
      orders[firstId] = [...orders[firstId]].reverse();
      server = reindex(server, orders);
      setLog(`${what}: conflict (the trip changed elsewhere).`);
      throw new PreviewConflict("version");
    }
    if (baseVersion !== server.version) throw new PreviewConflict("version");
    server = change(server);
    setLog(`${what}: saved as version ${server.version}.`);
    return server;
  };

  const api: LiveDayApi = {
    reorderStops: (input) =>
      save(
        "Reorder",
        (t) => reindex(t, { ...ordersOf(t), [input.dayId]: input.orderedStopIds }),
        input.baseVersion,
      ),
    moveStop: (input) =>
      save(
        "Move to another day",
        (t) => {
          const orders = ordersOf(t);
          for (const id of Object.keys(orders)) {
            orders[id] = orders[id].filter((s) => s !== input.stopId);
          }
          orders[input.toDayId].splice(input.toIndex, 0, input.stopId);
          return reindex(t, orders);
        },
        input.baseVersion,
      ),
    addStop: (input) =>
      save(
        "Add stop",
        (t) => ({
          ...t,
          version: t.version + 1n,
          days: t.days.map((d) =>
            d.id === input.dayId ? { ...d, stops: withAdded(d.stops, input, t.version) } : d,
          ),
        }),
        input.baseVersion,
      ),
    removeStop: (input) =>
      save(
        "Remove",
        (t) => {
          const orders = ordersOf(t);
          orders[input.dayId] = orders[input.dayId].filter((s) => s !== input.stopId);
          return reindex(t, orders);
        },
        input.baseVersion,
      ),
    setStopLocked: (input) =>
      save(
        input.locked ? "Lock" : "Unlock",
        (t) => ({
          ...t,
          version: t.version + 1n,
          days: t.days.map((d) => ({
            ...d,
            stops: d.stops.map((s) => (s.id === input.stopId ? { ...s, locked: input.locked } : s)),
          })),
        }),
        input.baseVersion,
      ),
    suggestStopOrder: async (request) => {
      await wait(350);
      return previewOrder(request);
    },
    fetchTrip: async () => {
      await wait(200);
      return server;
    },
    markStop: async (input) => {
      await wait(250);
      if (offline()) throw new TypeError("Failed to fetch");
      server = {
        ...server,
        days: server.days.map((d) => ({
          ...d,
          stops: d.stops.map((s) => (s.id === input.stopId ? { ...s, mark: input.status } : s)),
        })),
      };
      setLog(`Tick: ${input.status}.`);
    },
    isConflict: (err) => err instanceof PreviewConflict,
  };

  const chip =
    "inline-flex h-8 items-center rounded-md border border-border bg-card px-2 text-xs font-medium";

  return (
    <div class="flex h-[calc(100dvh-4rem)] flex-col">
      <div
        class="flex flex-none items-center gap-2 overflow-x-auto whitespace-nowrap border-b border-border bg-muted/60 px-3 py-1.5 text-xs"
        style={{ display: seedOf.bare ? "none" : undefined }}
      >
        <span class="hidden md:inline font-coord text-[0.6875rem] uppercase tracking-wider text-muted-foreground">
          Preview · fixture data
        </span>
        <For each={["owner", "read_only", "signed_out"] as LiveDayAccess[]}>
          {(a) => (
            <button
              type="button"
              class={chip}
              aria-pressed={access() === a ? "true" : "false"}
              style={{ "font-weight": access() === a ? "700" : undefined }}
              onClick={() => setAccess(a)}
            >
              {a.replace("_", " ")}
            </button>
          )}
        </For>
        <button type="button" class={chip} onClick={() => setOffline(!offline())}>
          {offline() ? "Go online" : "Go offline"}
        </button>
        <button
          type="button"
          class={chip}
          data-testid="conflict"
          onClick={() => setConflictNext(true)}
        >
          {conflictNext() ? "Next save conflicts" : "Conflict on next save"}
        </button>
        <span class="ml-auto hidden text-muted-foreground md:inline" data-testid="log">
          {log()}
        </span>
      </div>
      <div class="min-h-0 flex-1">
        <Loading fallback={<div class="h-full w-full bg-muted" />}>
          <LiveDay
            trip={trip()}
            loading={state === "loading"}
            dayId={dayId()}
            onDayChange={setDayId}
            access={access()}
            api={api}
            orderTools={!seedOf.oldServer}
            loadPlaces={() =>
              new Promise<DayPlace[]>((resolve) => setTimeout(() => resolve(PREVIEW_PLACES), 400))
            }
            online={offline() ? false : undefined}
            onTrip={(t) => setTrip(t)}
            onMarkSaved={(stopId, status) =>
              setTrip((t) => ({
                ...t,
                days: t.days.map((d) => ({
                  ...d,
                  stops: d.stops.map((s) => (s.id === stopId ? { ...s, mark: status } : s)),
                })),
              }))
            }
            onOverview={() => setLog("Overview: the host shows its other view here.")}
            searchPlaces={searchPreviewPlaces}
          />
        </Loading>
      </div>
    </div>
  );
}
