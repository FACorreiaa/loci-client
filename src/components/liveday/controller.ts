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
  chooseLeftoverCity,
  comeBackIds,
  leftDayId,
  leftoverCities,
  leftoverEnd,
  leftoverOrder,
  leftoverOrderPlan,
  leftoverStatus,
  leftoverStops,
  leftoversDayOf,
  type LeftoverCity,
  type LeftoverSession,
} from "@/lib/liveday/leftovers";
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
import { dayIdOfStop } from "@/lib/trips/progress";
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
  /**
   * False while the host has not yet heard whether the server has the order
   * tools. The walk waits for that answer within its `ORDER_WAIT_MS`. Left
   * out, `orderTools` is taken as known.
   */
  orderToolsKnown?: () => boolean;
  /**
   * Present, the screen is the leftovers walk (see `LiveDayProps.leftovers`):
   * `city` is the city key the host's link asks for.
   */
  leftovers?: () => { city?: string } | undefined;
  /** The walk's city, chosen here or picked by the traveller: the host writes it down. */
  onLeftCity?: (cityKey: string) => void;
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

/** The longest the walk waits for the server's order before it opens in trip order. */
export const ORDER_WAIT_MS = 3000;

/** The walk with no city: the trip had nothing left as it opened. */
const NOWHERE_LEFT = "left:";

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
  const leftAsk = createMemo(() => p.leftovers?.());
  /** The leftovers walk: one city's open and skipped stops, in an order fixed as it opens. */
  const leftOn = createMemo(() => leftAsk() !== undefined);
  const leftCity = createMemo(() => leftAsk()?.city);
  /**
   * Reordering needs the server; ticks do not (they wait on the device). The
   * walk is never reordered: its stops belong to several days.
   */
  const canReorder = createMemo(() => canEdit() && p.online() && !leftOn());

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

  // ---- the leftovers walk ----
  //
  // The walk's stops and order are fixed once per session: a refetch (a
  // tick's, another tab's edit) keeps them, so nothing reshuffles under the
  // traveller. A new city, another trip, or leaving the walk ends it.

  const [session, setSession] = createSignal<LeftoverSession | undefined>(undefined, {
    ownedWrite: true,
  });
  /** True while the walk waits for the server's order (at most `ORDER_WAIT_MS`). */
  const [ordering, setOrdering] = createSignal(false, { ownedWrite: true });
  /** Come-back stops put away with "Not now": shown skipped, nothing sent. */
  const [notNow, setNotNow] = createSignal<ReadonlySet<string>>(new Set(), { ownedWrite: true });

  /** The walk built last, settled or still waiting for its order. */
  let walk: { tripId: string; cityKey: string | undefined } | undefined;
  /** Bumped by every build: an order that answers an older one is dropped. */
  let build = 0;
  let orderTimer: ReturnType<typeof setTimeout> | undefined;
  /** A walk waiting to hear whether the server has the order tools, within its wait. */
  let probeWait: { build: number; ask: () => void; keep: () => void } | undefined;
  onCleanup(() => {
    build += 1;
    clearTimeout(orderTimer);
  });

  createEffect(
    () => ({ on: leftOn(), id: tripId(), asked: leftCity() }),
    ({ on, id, asked }) => {
      if (!on) {
        build += 1;
        clearTimeout(orderTimer);
        walk = undefined;
        probeWait = undefined;
        setSession(undefined);
        setOrdering(false);
        setNotNow(new Set<string>());
        return;
      }
      // The same walk: what keeps the list through every refetch.
      if (walk && walk.tripId === id && (asked === undefined || asked === walk.cityKey)) return;

      const mine = ++build;
      clearTimeout(orderTimer);
      probeWait = undefined;
      setNotNow(new Set<string>());
      const trip = untrack(p.trip);
      const left = leftoverStops(trip);
      const cityKey = chooseLeftoverCity(left, {
        asked,
        fix: untrack(p.location.fix) ?? undefined,
      });
      walk = { tripId: id, cityKey };
      if (cityKey === undefined) {
        setSession({ tripId: id, cityKey: undefined, order: [], comeBack: new Set<string>() });
        setOrdering(false);
        return;
      }
      const comeBack = comeBackIds(left, cityKey);
      const { tripOrder } = leftoverOrderPlan(left, cityKey);
      const opening = leftoversDayOf(trip, { cityKey, order: tripOrder });
      const begin = opening
        ? resolveStart(
            opening,
            untrack(p.location.state),
            loadStartPrefs(id, leftDayId(cityKey)).choice,
          )
        : undefined;
      // A route that begins at a stop only because there was nowhere else to begin has no origin.
      const origin =
        begin && !(begin.kind === "stop" && !begin.chosen) ? begin.position : undefined;
      const plan = leftoverOrderPlan(left, cityKey, origin);

      let settled = false;
      const open = (order: string[]) => {
        if (settled || mine !== build) return;
        settled = true;
        clearTimeout(orderTimer);
        probeWait = undefined;
        setSession({ tripId: id, cityKey, order, comeBack });
        setOrdering(false);
        if (asked === cityKey) return;
        // After this flush, not inside it: the host reads its own state to
        // write its address, which an effect's apply must not do.
        queueMicrotask(() => {
          if (mine === build) p.onLeftCity?.(cityKey);
        });
      };

      const api = untrack(p.api);
      const request = plan.request;
      const tools = p.orderTools ? untrack(p.orderTools) : false;
      const known = p.orderToolsKnown ? untrack(p.orderToolsKnown) : true;
      if (!request || !untrack(p.online) || !api.suggestStopOrder || (!tools && known)) {
        open(leftoverOrder(plan));
        return;
      }
      const ask = () => {
        void (async () => {
          try {
            open(leftoverOrder(plan, await api.suggestStopOrder!(request)));
          } catch (err) {
            logger.warn("[liveday] leftovers order failed", err);
            open(leftoverOrder(plan));
          }
        })();
      };
      setOrdering(true);
      // One wait from here, whether for the server's answer or for word that it can give one.
      orderTimer = setTimeout(() => open(leftoverOrder(plan)), ORDER_WAIT_MS);
      if (tools) ask();
      else probeWait = { build: mine, ask, keep: () => open(leftoverOrder(plan)) };
    },
  );

  // The answer about the order tools came in while the walk waits for it.
  createEffect(
    () => ({ tools: p.orderTools?.() ?? false, known: p.orderToolsKnown?.() ?? true }),
    ({ tools, known }) => {
      const wait = probeWait;
      if (!wait || wait.build !== build || (!tools && !known)) return;
      probeWait = undefined;
      if (tools) wait.ask();
      else wait.keep();
    },
  );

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

  /** The walk's day: the session's stops in its order, each with its own day's status. */
  const leftDay = (): LiveDay | undefined => {
    const s = session();
    if (!s) return undefined;
    const trip = p.trip();
    if (s.cityKey === undefined) return { tripId: trip.id, dayId: NOWHERE_LEFT, stops: [] };
    const base = leftoversDayOf(
      trip,
      { cityKey: s.cityKey, order: s.order },
      { movedFar: p.movedFar?.() },
    );
    // Every day of the city left the trip: an empty walk, not one still on its way.
    if (!base) return { tripId: trip.id, dayId: leftDayId(s.cityKey), stops: [] };
    const away = notNow();
    const stops = base.stops.map((st): LiveStop => {
      const back = s.comeBack.has(st.id);
      const status = leftoverStatus(marks.shown(st.id, st.status), back, away.has(st.id));
      return back && status === "open" ? { ...st, status, comeBack: true } : { ...st, status };
    });
    return { ...base, stops };
  };

  /**
   * The day as shown: the server's stops in the queue's order, with unsaved
   * ticks on top. In the walk, the walk's day; undefined while it waits for
   * its order.
   */
  const day = createMemo((): LiveDay | undefined => {
    rev();
    if (leftOn()) return leftDay();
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

  /** What the start and mode are remembered under; nothing while the walk waits for its order. */
  const prefsKey = createMemo((): string | undefined => {
    if (!leftOn()) return p.dayId();
    const s = session();
    if (!s) return undefined;
    return s.cityKey === undefined ? NOWHERE_LEFT : leftDayId(s.cityKey);
  });
  const [prefs, setPrefs] = createSignal<StartPrefs>(() => {
    const key = prefsKey();
    return key === undefined ? {} : loadStartPrefs(tripId(), key);
  });
  const mode = createMemo((): TravelMode => prefs().mode ?? "walk");

  const writePrefs = (next: StartPrefs) => {
    setPrefs(next);
    const key = untrack(prefsKey);
    if (key !== undefined) saveStartPrefs(untrack(tripId), key, next);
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

  /**
   * A tick in the walk lands on the stop's own day. A come-back stop the
   * server still has as skipped is put away ("Not now") and brought back
   * without a call: the server already says what it would be told.
   */
  const markLeft = (stopId: string, status: StopStatus): boolean => {
    const s = untrack(session);
    if (!s) return false;
    if (s.comeBack.has(stopId)) {
      const quiet =
        status !== "done" &&
        untrack(stopsById).get(stopId)?.status === "skipped" &&
        // A tick still on its way says otherwise: this one goes after it.
        !untrack(() => marks.unconfirmed().has(stopId));
      setNotNow((was) => {
        const next = new Set(was);
        if (status === "skipped") next.add(stopId);
        else next.delete(stopId);
        return next;
      });
      if (quiet) return true;
    }
    const dayId = dayIdOfStop(untrack(p.trip), stopId);
    if (!dayId) return false;
    marks.set(dayId, stopId, status);
    return true;
  };

  const mark = (stopId: string, status: StopStatus, via: "row" | "arrival" = "row") => {
    if (!untrack(canEdit) || isAdding(stopId)) return;
    if (untrack(leftOn)) {
      if (!markLeft(stopId, status)) return;
    } else {
      marks.set(untrack(p.dayId), stopId, status);
    }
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

  const canAdd = createMemo(() => canEdit() && !!p.api().addStop && !leftOn());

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

  /** The walk's city and its close; undefined outside the walk. */
  const left = createMemo(
    ():
      | {
          cityKey: string | undefined;
          cityName: string;
          cities: LeftoverCity[];
          end?: { title: string; next?: LeftoverCity };
        }
      | undefined => {
      if (!leftOn()) return undefined;
      const cityKey = session()?.cityKey;
      // Live, so the counts fall as stops are seen: ticks not yet sent included, as in the header.
      rev();
      const cities = leftoverCities(
        leftoverStops(p.trip(), (id, server) => marks.shown(id, server)),
      );
      const cityName = day()?.city ?? cities.find((c) => c.key === cityKey)?.name ?? "";
      const statuses = stops().map((s) => s.status);
      // No stops is no close: still ordering, nothing left, or the city's stops all gone.
      const end =
        cityKey !== undefined && statuses.length > 0
          ? leftoverEnd({ cityName, statuses, others: cities.filter((c) => c.key !== cityKey) })
          : undefined;
      return { cityKey, cityName, cities, end };
    },
  );

  const dismissSuggestion = () => {
    if (!untrack(held)) return;
    setHeld(undefined);
    p.track("live_day_best_order", { outcome: "kept" });
  };

  return {
    day,
    stops,
    left,
    ordering,
    /** The mark a stop shows, ticks not yet confirmed included: for progress read off the trip. */
    shownMark: (stopId: string, server: StopStatus): StopStatus => {
      rev();
      return marks.shown(stopId, server);
    },
    /** Another city's walk: the host writes it into its address, and that starts it. */
    pickLeftCity: (cityKey: string) => p.onLeftCity?.(cityKey),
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
