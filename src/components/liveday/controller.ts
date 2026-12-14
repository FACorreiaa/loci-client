/* ============================================================
   The live day's one controller.

   It joins the pieces in src/lib/liveday (the day model, the
   start policy, the leg cache, the save queue, the ticks and the
   arrival rule) into what the screen reads and the things it can
   do. Those pieces know nothing about Solid; this is where their
   callbacks become signals.
   ============================================================ */

import { Code, ConnectError } from "@connectrpc/connect";
import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import type { Trip } from "@/lib/api/trips";
import type { AnalyticsEvent, AnalyticsProperties } from "@/lib/analytics";
import { arrivalOffer, dismissArrival, noArrival, onFix, type Fix } from "@/lib/liveday/arrival";
import { liveDayOf, routeOf, type DayModelOptions } from "@/lib/liveday/day-model";
import { isAborted, round5 } from "@/lib/liveday/directions";
import { orderAfterOpenMove } from "@/lib/liveday/fold";
import {
  createLegCache,
  drawLegs,
  estimateLeg,
  loadOtherRoutes,
  mapboxLimit,
  nextAnchor,
  sumLegs,
  type DrawnLeg,
  type FetchLegs,
  type RouteLeg,
  type RouteTotal,
  type StartAnchor,
} from "@/lib/liveday/leg-cache";
import { mapsHandoff, type Handoff, type MapsSurface } from "@/lib/liveday/maps-handoff";
import {
  loadStartPrefs,
  resolveStart,
  saveStartPrefs,
  type ResolvedStart,
  type StartChoice,
  type StartPrefs,
} from "@/lib/liveday/origin";
import { createReorderQueue, type NewStop } from "@/lib/liveday/reorder-queue";
import {
  orderRequest,
  orderRequestKey,
  orderSuggestion,
  type OrderSuggestion,
} from "@/lib/liveday/stop-order";
import {
  TRAVEL_MODES,
  type Coord,
  type LiveDay,
  type LiveStop,
  type RoutePoint,
  type StopStatus,
  type TravelMode,
} from "@/lib/liveday/types";
import { logger } from "@/lib/logger";
import { createTripMarks } from "./trip-marks";
import type { LiveDayAccess, LiveDayApi, LiveLocation } from "./types";

export interface LiveDayInput {
  trip: () => Trip;
  dayId: () => string;
  access: () => LiveDayAccess;
  /** The account the page is shown to; its unsent ticks are the ones shown and sent. */
  accountId: () => string | null;
  /** Who a call would be made as at this moment (see `MarksDeps`). */
  signedInAs: () => string | null;
  api: () => LiveDayApi;
  location: LiveLocation;
  online: () => boolean;
  fetchLegs: FetchLegs;
  surface: () => MapsSurface;
  movedFar?: () => DayModelOptions["movedFar"];
  /** The server locks stops and suggests orders (see `useStopOrderSupport`). */
  orderTools?: () => boolean;
  onTrip: (trip: Trip) => void;
  onMarkSaved?: (stopId: string, status: StopStatus) => void;
  /** Records a product event. No coordinates and no place names go in. */
  track: (event: AnalyticsEvent, properties?: AnalyticsProperties) => void;
}

/** A leg as the screen shows it. `pending` means the street route is still on its way. */
export type ShownLeg = DrawnLeg & { pending?: boolean };

/** Something the traveller is told once, in the notices strip. */
export interface LiveNotice {
  kind:
    | "conflict"
    | "save_failed"
    | "tick_refused"
    | "remove_failed"
    | "add_failed"
    | "lock_failed"
    | "order_failed"
    | "order_same";
  text: string;
}

const NOTICE_TEXT: Record<LiveNotice["kind"], string> = {
  conflict: "This trip changed somewhere else. The order shown is the saved one.",
  save_failed: "We couldn't save the new order. It is back to how it was.",
  tick_refused: "We couldn't save that tick. It is back to how it was.",
  remove_failed: "We couldn't remove that stop. Try again.",
  add_failed: "We couldn't add that stop. Try again.",
  lock_failed: "We couldn't change that stop's lock. It is back to how it was.",
  order_failed: "We couldn't find a better order. Try again.",
  order_same: "This order is already about as short as it gets.",
};

const pointKey = (c: Coord) => `${round5(c.latitude)},${round5(c.longitude)}`;

export function createLiveDay(p: LiveDayInput) {
  // The lib modules call back from timers and promises. Each callback bumps
  // this, and every memo that asks them something reads it first.
  const [rev, setRev] = createSignal(0, { ownedWrite: true });
  const bump = () => setRev((n) => n + 1);
  const [notice, setNotice] = createSignal<LiveNotice | undefined>(undefined, {
    ownedWrite: true,
  });
  const tell = (kind: LiveNotice["kind"]) => setNotice({ kind, text: NOTICE_TEXT[kind] });

  const tripId = createMemo(() => p.trip().id);
  const canEdit = createMemo(() => p.access() === "owner");
  /** Reordering needs the server; ticks do not (they wait on the device). */
  const canReorder = createMemo(() => canEdit() && p.online());

  // ---- saving the order ----

  const queue = createMemo(() => {
    tripId();
    // Seeded with the trip as it is now; later trips arrive through `serverChanged` below.
    const q = createReorderQueue<Trip>(untrack(p.trip), {
      reorder: (input) => p.api().reorderStops(input),
      move: (input) => p.api().moveStop(input),
      add: (input) =>
        p.api().addStop?.(input) ?? Promise.reject(new Error("This trip takes no new stops here")),
      remove: (input) =>
        p.api().removeStop?.(input) ??
        Promise.reject(new Error("This trip's stops cannot be removed here")),
      lock: (input) =>
        p.api().setStopLocked?.(input) ??
        Promise.reject(new Error("This trip's stops cannot be locked here")),
      fetchTrip: (id) => p.api().fetchTrip(id),
      isConflict: (err) => p.api().isConflict(err),
      isGone: (err) => err instanceof ConnectError && err.code === Code.NotFound,
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      onChange: bump,
      onTrip: (trip) => p.onTrip(trip),
      onProblem: (problem, change) =>
        tell(
          problem === "conflict"
            ? "conflict"
            : change === "add"
              ? "add_failed"
              : change === "remove"
                ? "remove_failed"
                : change === "lock"
                  ? "lock_failed"
                  : "save_failed",
        ),
    });
    return q;
  });

  // Leaving the screen (or the trip) sends what is waiting at once. An effect's
  // returned cleanup, not `onCleanup` in the memo above: sending marks the
  // host's view busy, a signal write Solid allows only from here.
  createEffect(
    () => queue(),
    (q) => () => void q.flush(),
  );

  createEffect(
    () => ({ q: queue(), trip: p.trip() }),
    ({ q, trip }) => q.serverChanged(trip),
  );

  // ---- ticks ----

  const marks = createTripMarks({
    tripId,
    accountId: p.accountId,
    signedInAs: p.signedInAs,
    may: canEdit,
    online: p.online,
    mark: (input) => p.api().markStop(input),
    onSaved: (stopId, status) => p.onMarkSaved?.(stopId, status),
    onRefused: () => tell("tick_refused"),
    // Another tab had the answer: show what the server now says.
    reread: async () => p.onTrip(await p.api().fetchTrip(untrack(tripId))),
  });

  // ---- the day ----

  const stopsById = createMemo(() => {
    const trip = p.trip();
    const opts: DayModelOptions = { movedFar: p.movedFar?.() };
    const all = new Map<string, LiveStop>();
    for (const d of trip.days) {
      for (const s of liveDayOf(trip, d.id, opts)?.stops ?? []) all.set(s.id, s);
    }
    return all;
  });

  /** The day as shown: the server's stops in the queue's order, with unsaved ticks on top. */
  const day = createMemo((): LiveDay | undefined => {
    rev();
    const trip = p.trip();
    const base = liveDayOf(trip, p.dayId());
    if (!base) return undefined;
    const known = stopsById();
    const q = queue();
    // A stop being added is on the list and the map before the server has it.
    const adding = new Map(q.pending().map((a) => [a.tempId, a.stop]));
    const locks = q.locks();
    const stops = q.order(base.dayId).flatMap((id): LiveStop[] => {
      const s = known.get(id);
      if (s)
        return [{ ...s, status: marks.shown(s.id, s.status), locked: locks[s.id] ?? s.locked }];
      const fresh = adding.get(id);
      if (!fresh) return [];
      const placed =
        typeof fresh.latitude === "number" &&
        typeof fresh.longitude === "number" &&
        (fresh.latitude !== 0 || fresh.longitude !== 0);
      return [
        {
          id,
          name: fresh.name,
          position: placed ? { latitude: fresh.latitude!, longitude: fresh.longitude! } : undefined,
          status: "open",
          locked: false,
          doubtful: false,
          city: base.city,
        },
      ];
    });
    return { ...base, stops };
  });

  const stops = createMemo(() => day()?.stops ?? []);
  const keptTicks = createMemo(() => marks.kept());

  // ---- start and mode, remembered per trip day ----

  const [prefs, setPrefs] = createSignal<StartPrefs>(() => loadStartPrefs(tripId(), p.dayId()));
  const mode = createMemo((): TravelMode => prefs().mode ?? "walk");

  const writePrefs = (next: StartPrefs) => {
    setPrefs(next);
    saveStartPrefs(untrack(tripId), untrack(p.dayId), next);
  };

  /** Where "my location" was when the first leg was last worked out, and when. */
  let anchor: StartAnchor | undefined;
  /** Bumped when a wait is over and something should be looked at again. */
  const [clock, setClock] = createSignal(0, { ownedWrite: true });

  const anchored = createMemo((): { start?: ResolvedStart; retryInMs?: number } => {
    clock();
    const d = day();
    if (!d) return {};
    const resolved = resolveStart(d, p.location.state(), prefs().choice);
    // The anchor outlives a start elsewhere: a position that comes and goes
    // must not ask for a new first leg each time it is back.
    if (resolved?.kind !== "my_location") return { start: resolved };
    // Moving does not ask for a new first leg on every fix: see `nextAnchor`.
    const next = nextAnchor(anchor, resolved.position, Date.now());
    anchor = next.anchor;
    return { start: { ...resolved, position: anchor.at }, retryInMs: next.retryInMs };
  });
  const start = createMemo(() => anchored().start);

  // The traveller went far enough within the 30 s and may now be standing
  // still: no new fix would come to move the start, so the clock does.
  createEffect(
    () => anchored().retryInMs,
    (ms) => {
      if (ms === undefined) return undefined;
      const timer = setTimeout(() => setClock((n) => n + 1), ms);
      return () => clearTimeout(timer);
    },
  );

  const route = createMemo((): RoutePoint[] => {
    const d = day();
    return d ? routeOf(d, start()) : [];
  });

  // ---- legs ----

  /** Until when Mapbox asked to be left alone (a 429); 0 when it has not. */
  const [limitedUntil, setLimitedUntil] = createSignal(mapboxLimit.until, { ownedWrite: true });
  /** Bumped when that wait is over: the same route is asked for again. */
  const [attempt, setAttempt] = createSignal(0, { ownedWrite: true });
  const cache = createLegCache((points, m, signal) => p.fetchLegs(points, m, signal), {
    onLimited: setLimitedUntil,
    limit: mapboxLimit,
  });
  onCleanup(() => cache.clear());

  createEffect(
    () => limitedUntil(),
    (until) => {
      if (until <= Date.now()) return undefined;
      // A little after, never before: a timer that fires early would find the
      // wait still on and nothing would ask again.
      const timer = setTimeout(() => setAttempt((n) => n + 1), until - Date.now() + 250);
      return () => clearTimeout(timer);
    },
  );

  /** What to fetch. Equal keys mean the same points in the same mode: nothing to ask again. */
  const plan = createMemo(
    () => {
      const points = route().map((r) => r.position);
      const m = mode();
      const pointsKey = points.map(pointKey).join(";");
      // What the other modes' totals belong to: the stops and their order,
      // not where the traveller happens to be. Moving changes `pointsKey`
      // (the first leg) and leaves this alone.
      const moving = start()?.kind === "my_location";
      const dayKey = `${moving ? "me;" : ""}${points
        .slice(moving ? 1 : 0)
        .map(pointKey)
        .join(";")}`;
      return {
        key: `${m}|${pointsKey}|${attempt()}`,
        dayKey,
        points,
        mode: m,
        online: p.online(),
      };
    },
    { equals: (a, b) => a.key === b.key && a.online === b.online },
  );

  const [fetched, setFetched] = createSignal<{ key: string; legs: RouteLeg[] }>(
    { key: "", legs: [] },
    { ownedWrite: true },
  );
  /**
   * Each mode's total for the day's stops in their order (`dayKey`). The
   * selected mode's is written whenever its route arrives; the others are
   * asked for once per `dayKey`, so not because the traveller moved.
   */
  const [dayTotals, setDayTotals] = createSignal<{
    dayKey: string;
    by: Partial<Record<TravelMode, RouteTotal>>;
  }>({ dayKey: "", by: {} }, { ownedWrite: true });
  /** The modes that have had their answer under a `dayKey`; one Mapbox turned away (a 429) has not. */
  let askedFor = { dayKey: "", modes: new Set<TravelMode>() };

  /** The plan whose street answer did not come: its estimates are all there will be. */
  const [failedKey, setFailedKey] = createSignal("", { ownedWrite: true });

  createEffect(
    () => plan(),
    (pl) => {
      if (pl.points.length < 2 || !pl.online) return undefined;
      const stop = new AbortController();
      void (async () => {
        try {
          const keep = (m: TravelMode, got: readonly RouteLeg[]) => {
            if (!got.some((l) => l.failure === "rate_limited")) askedFor.modes.add(m);
            setDayTotals((was) => ({
              dayKey: pl.dayKey,
              by: { ...(was.dayKey === pl.dayKey ? was.by : {}), [m]: sumLegs(got) },
            }));
          };
          const legs = await cache.route(pl.points, pl.mode, stop.signal);
          setFetched({ key: pl.key, legs });
          // The other modes: once for these stops in this order. A move, or
          // picking another mode, finds them asked for and asks nothing.
          if (askedFor.dayKey !== pl.dayKey) askedFor = { dayKey: pl.dayKey, modes: new Set() };
          keep(pl.mode, legs);
          const missing = TRAVEL_MODES.filter((m) => m !== pl.mode && !askedFor.modes.has(m));
          await loadOtherRoutes(cache, pl.points, missing, keep, stop.signal);
        } catch (err) {
          if (isAborted(err)) return;
          logger.warn("[liveday] route failed", err);
          // Stop saying "Finding the way": show the estimates as estimates.
          setFailedKey(pl.key);
        }
      })();
      return () => stop.abort();
    },
  );

  /**
   * The legs to draw now. Until the street answer for these exact points is
   * in, legs already known are drawn as they are and the rest as straight
   * lines, so a reorder only disturbs the legs it changed.
   */
  const legs = createMemo((): ShownLeg[] => {
    const pl = plan();
    const r = route();
    const got = fetched();
    if (got.key === pl.key && got.legs.length === r.length - 1) return drawLegs(r, got.legs);
    const stand = pl.points.slice(1).map((to, i): RouteLeg => {
      const from = pl.points[i];
      const real = cache.peek(from, to, pl.mode);
      return real
        ? { ...real, from, to, mode: pl.mode, estimate: false }
        : estimateLeg(from, to, pl.mode);
    });
    const waiting = pl.online && failedKey() !== pl.key;
    return drawLegs(r, stand).map((leg) => ({ ...leg, pending: waiting && leg.estimate }));
  });

  const legTo = createMemo(() => {
    const by = new Map<string, ShownLeg>();
    for (const leg of legs()) if (leg.toStopId) by.set(leg.toStopId, leg);
    return by;
  });

  /** Each mode's total for the day; nothing while it is still loading. */
  const totals = createMemo((): Partial<Record<TravelMode, RouteTotal>> => {
    const pl = plan();
    const now = legs();
    const out: Partial<Record<TravelMode, RouteTotal>> = {};
    if (pl.points.length < 2) return out;
    if (!now.some((l) => l.pending)) out[pl.mode] = sumLegs(now);
    const others = dayTotals();
    for (const m of TRAVEL_MODES) {
      if (m === pl.mode) continue;
      if (!pl.online) {
        out[m] = sumLegs(pl.points.slice(1).map((to, i) => estimateLeg(pl.points[i], to, m)));
      } else if (others.dayKey === pl.dayKey) {
        out[m] = others.by[m];
      }
    }
    return out;
  });

  // ---- what comes next ----

  /**
   * The stop to go to now. A route that begins at a stop only because there
   * was nowhere else to begin has not been to that stop yet.
   */
  const nextStopId = createMemo(() => {
    const s = start();
    const r = route();
    if (s?.kind === "stop" && !s.chosen) return r[0]?.stopId;
    return r[1]?.stopId;
  });

  /** What is left to do, in order: the rows the traveller drags. */
  const openStops = createMemo(() => stops().filter((s) => s.status === "open"));
  /** Done and skipped, in the day's order: folded into one line. */
  const foldedStops = createMemo(() => stops().filter((s) => s.status !== "open"));
  const openCount = createMemo(() => openStops().length);
  const allDone = createMemo(() => stops().length > 0 && openCount() === 0);

  // ---- arrival ----

  const [arrival, setArrival] = createSignal(noArrival(), { ownedWrite: true });
  let lastFix: Fix | null = null;
  createEffect(
    () => ({ fix: p.location.fix(), stops: stops(), may: canEdit() }),
    ({ fix, stops: now, may }) => {
      // Each fix counts once, however often the stops change around it.
      if (!fix || fix === lastFix || !may) return;
      lastFix = fix;
      setArrival((was) => onFix(was, now, fix));
    },
  );
  const arrived = createMemo(() => (canEdit() ? arrivalOffer(arrival(), stops()) : undefined));

  // ---- Google Maps ----

  const handoffFor = (m: TravelMode | "transit"): Handoff | undefined => {
    const s = start();
    if (!s) return undefined;
    return mapsHandoff({ route: route(), startKind: s.kind, mode: m, surface: p.surface() });
  };
  const handoff = createMemo(() => handoffFor(mode()));
  const transit = createMemo(() => handoffFor("transit"));

  // ---- what the traveller can do ----

  /** True for a stop the server has not answered for yet: it cannot be ticked, moved to another day or removed. */
  const isAdding = (stopId: string) =>
    untrack(queue)
      .pending()
      .some((a) => a.tempId === stopId);

  const mark = (stopId: string, status: StopStatus, via: "row" | "arrival" = "row") => {
    if (!untrack(canEdit) || isAdding(stopId)) return;
    marks.set(untrack(p.dayId), stopId, status);
    p.track("live_day_stop_marked", { status, via });
  };

  /**
   * A drop or an arrow press among the open stops: `from` and `to` count open
   * stops only. The whole day's order is what is saved (see `orderAfterOpenMove`).
   * Answers whether anything moved.
   */
  const reorder = (from: number, to: number, method: "drag" | "keyboard"): boolean => {
    if (!untrack(canReorder)) return false;
    const dayId = untrack(p.dayId);
    const ids = untrack(queue).order(dayId);
    const open = new Set(untrack(openStops).map((s) => s.id));
    const count = open.size;
    if (from === to || from < 0 || to < 0 || from >= count || to >= count) return false;
    untrack(queue).drop(
      dayId,
      orderAfterOpenMove(ids, (id) => open.has(id), from, to),
    );
    p.track("itinerary_stop_edited", { action: "move", surface: "live_day", method });
    return true;
  };

  /** To the end of another day. Answers whether it was taken. */
  const moveToDay = (stopId: string, toDayId: string, method: "drag" | "keyboard"): boolean => {
    if (!untrack(canReorder) || toDayId === untrack(p.dayId) || isAdding(stopId)) return false;
    const q = untrack(queue);
    q.moveToDay(stopId, toDayId, q.order(toDayId).length);
    p.track("itinerary_stop_edited", { action: "move_day", surface: "live_day", method });
    return true;
  };

  /**
   * Removes a stop. It leaves the list at once and is removed in turn with
   * the drops and the adds (one queue), so two quick removes each go out on
   * the version the one before saved, and a stale version is read again and
   * retried like any other change.
   */
  const remove = (stopId: string) => {
    if (!untrack(canReorder) || !untrack(p.api).removeStop || isAdding(stopId)) return;
    if (!untrack(queue).remove(stopId)) return;
    p.track("itinerary_stop_edited", { action: "remove", surface: "live_day" });
  };

  /**
   * Adds a stop to the day on screen: right after `afterStopId` when given,
   * else at the end. It is saved in turn with the drops (one queue), so an
   * add and a reorder never go out against the same version. Answers whether
   * it was taken.
   */
  const addStop = (
    stop: NewStop,
    method: "search" | "named" | "long_press" | "map_place",
    afterStopId?: string,
  ): boolean => {
    if (!untrack(canReorder) || !untrack(p.api).addStop) return false;
    if (untrack(queue).add(untrack(p.dayId), stop, afterStopId) === undefined) return false;
    p.track("itinerary_stop_edited", { action: "add", surface: "live_day", method });
    return true;
  };

  const canAdd = createMemo(() => canEdit() && !!p.api().addStop);

  // ---- locking a stop, and "Best order" ----

  /** Locks and Best order need the server to have them, and to be reachable. */
  const canLock = createMemo(
    () => canReorder() && (p.orderTools?.() ?? false) && !!p.api().setStopLocked,
  );

  const setLocked = (stopId: string, locked: boolean) => {
    if (!untrack(canLock) || isAdding(stopId)) return;
    if (!untrack(queue).lock(stopId, locked)) return;
    p.track("itinerary_stop_edited", { action: locked ? "lock" : "unlock", surface: "live_day" });
  };

  const saving = () => {
    rev();
    return queue().busy();
  };

  /** The question Best order would ask of the day as it is shown. */
  const askable = createMemo(() => orderRequest(stops(), start()));
  const [held, setHeld] = createSignal<OrderSuggestion | undefined>(undefined, {
    ownedWrite: true,
  });
  const [asking, setAsking] = createSignal(false, { ownedWrite: true });

  /**
   * The suggestion still on offer. It answered one question about one day:
   * another day, an unsaved change, or a day that now asks something else
   * (a tick, a lock, a new start) makes it stale, and it is no longer shown.
   */
  const suggestion = createMemo(() => {
    const s = held();
    const now = askable();
    if (!s || !now || s.dayId !== p.dayId() || saving()) return undefined;
    return s.key === orderRequestKey(now) ? s : undefined;
  });

  const canSuggestOrder = createMemo(
    () => canLock() && !!p.api().suggestStopOrder && askable() !== undefined && !saving(),
  );

  const suggestOrder = async () => {
    const api = untrack(p.api);
    const request = untrack(askable);
    if (!untrack(canSuggestOrder) || untrack(asking) || !api.suggestStopOrder || !request) return;
    const dayId = untrack(p.dayId);
    setAsking(true);
    try {
      const found = orderSuggestion(dayId, request, await api.suggestStopOrder(request));
      if (found) setHeld(found);
      else tell("order_same");
      p.track("live_day_best_order", { outcome: found ? "offered" : "same" });
    } catch (err) {
      logger.warn("[liveday] best order failed", err);
      tell("order_failed");
      p.track("live_day_best_order", { outcome: "failed" });
    } finally {
      setAsking(false);
    }
  };

  /** Takes the suggested order: one reorder, saved like a drag. */
  const acceptSuggestion = () => {
    const s = untrack(suggestion);
    setHeld(undefined);
    if (!s || !untrack(canReorder)) return;
    untrack(queue).drop(s.dayId, s.order);
    p.track("live_day_best_order", { outcome: "taken" });
  };

  const dismissSuggestion = () => {
    if (!untrack(held)) return;
    setHeld(undefined);
    p.track("live_day_best_order", { outcome: "kept" });
  };

  return {
    day,
    stops,
    canAdd,
    addStop,
    start,
    route,
    legs,
    legTo,
    totals,
    mode,
    choice: () => prefs().choice,
    nextStopId,
    openStops,
    foldedStops,
    openCount,
    allDone,
    arrived,
    handoff,
    transit,
    notice,
    keptTicks,
    canEdit,
    canReorder,
    canLock,
    setLocked,
    canSuggestOrder,
    asking,
    suggestion,
    suggestOrder,
    acceptSuggestion,
    dismissSuggestion,
    /** True while an order is unsaved or being saved. */
    saving,
    setMode: (m: TravelMode) => {
      writePrefs({ ...untrack(prefs), mode: m });
      p.track("live_day_mode_changed", { mode: m });
    },
    /** Picks a start; nothing puts back the default. */
    setChoice: (choice: StartChoice | undefined) => {
      writePrefs({ ...untrack(prefs), choice });
      p.track("live_day_start_changed", { kind: choice?.kind ?? "default" });
    },
    mark,
    reorder,
    moveToDay,
    remove,
    notYet: (stopId: string) => setArrival((was) => dismissArrival(was, stopId)),
    dismissNotice: () => setNotice(undefined),
    /** Sends a waiting order now: the page is being hidden or closed. */
    flush: () => untrack(queue).flush(),
    /** A fix reads the saved day: the waiting order goes first, then the kept ticks. */
    flushForFix: async (): Promise<void> => {
      await untrack(queue).flush();
      await marks.flush();
    },
    /** A fix changed these stops: their unconfirmed ticks are no longer the traveller's to send. */
    dropTicks: (stopIds: string[]): void => marks.drop(stopIds),
  };
}

export type LiveDayController = ReturnType<typeof createLiveDay>;
