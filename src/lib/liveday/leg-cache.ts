/* ============================================================
   Route legs, remembered.

   A leg is the way from one point to the next in one travel
   mode. Each real answer is kept by (from, to, mode), so after a
   reorder only the legs that changed are asked for, and all of
   them go out in a single request.

   When a request fails its legs are drawn as straight estimates
   and nothing is kept, so the next look asks again. The one
   exception is Mapbox saying "too many requests": then nothing
   is asked at all until the wait it names (at least a minute)
   is over.
   ============================================================ */

import { distanceKm } from "@/lib/itinerary/geo";
import {
  DirectionsError,
  isAborted,
  round5,
  type DirectionsFailure,
  type DirectionsLeg,
} from "./directions";
import type { Coord, RoutePoint, TravelMode } from "./types";

export interface RouteLeg extends DirectionsLeg {
  from: Coord;
  to: Coord;
  mode: TravelMode;
  /** A straight line and a guessed time: show it dashed, with "~". */
  estimate: boolean;
  /** Why the real answer is missing, when it is. */
  failure?: DirectionsFailure;
}

/** Legs for neighbouring pairs of `points`; `fetchDirections` with the rest filled in. */
export type FetchLegs = (
  points: Coord[],
  mode: TravelMode,
  signal: AbortSignal,
) => Promise<DirectionsLeg[]>;

/** Streets are longer than the straight line between their ends. */
const DETOUR = 1.3;
const METRES_PER_SECOND: Record<TravelMode, number> = { walk: 1.3, bike: 4.2, car: 7 };

/** Enough for many days of a trip; the oldest answers go first. */
const MAX_KEPT = 600;

const pointKey = (c: Coord) => `${round5(c.latitude)},${round5(c.longitude)}`;

export const legKey = (from: Coord, to: Coord, mode: TravelMode) =>
  `${mode}|${pointKey(from)}|${pointKey(to)}`;

/** The stand-in for a leg that could not be fetched. */
export function estimateLeg(
  from: Coord,
  to: Coord,
  mode: TravelMode,
  failure?: DirectionsFailure,
): RouteLeg {
  const meters = distanceKm(from, to) * 1000 * DETOUR;
  return {
    from,
    to,
    mode,
    meters,
    seconds: meters / METRES_PER_SECOND[mode],
    line: {
      type: "LineString",
      coordinates: [
        [from.longitude, from.latitude],
        [to.longitude, to.latitude],
      ],
    },
    estimate: true,
    failure,
  };
}

/** One request on its way, and how many callers still want it. */
interface Flight {
  controller: AbortController;
  /** The legs it will answer for. */
  keys: string[];
  waiters: number;
  settled: boolean;
  /** Never rejects: the failure, or nothing when the legs are in the cache. */
  done: Promise<DirectionsFailure | undefined>;
}

const aborted = () => new DirectionsError("aborted", "The route was no longer wanted");

const failureOf = (err: unknown): DirectionsFailure =>
  err instanceof DirectionsError ? err.kind : "network";

export interface LegCache {
  /**
   * The legs of a route, one per neighbouring pair of points. Resolves with
   * estimates where the real answer could not be had; rejects only when
   * `signal` aborts (with an "aborted" DirectionsError).
   */
  route(points: readonly Coord[], mode: TravelMode, signal?: AbortSignal): Promise<RouteLeg[]>;
  /** The real answer for a leg, if it is already known. */
  peek(from: Coord, to: Coord, mode: TravelMode): DirectionsLeg | undefined;
  /** Forgets everything and cancels what is on its way. */
  clear(): void;
}

/** After a 429 nothing is asked for at least this long, whatever `Retry-After` says. */
export const MIN_LIMIT_WAIT_MS = 60_000;

/** Until when Mapbox has asked to be left alone (ms); 0 when it has not. */
export interface RateLimit {
  until: number;
}

/** The page's one wait: it goes on when the day screen is closed and opened again. */
export const mapboxLimit: RateLimit = { until: 0 };

export interface LegCacheOptions {
  /** The clock, in milliseconds. */
  now?: () => number;
  /** Mapbox answered 429: nothing will be asked before `untilMs`. Ask again then. */
  onLimited?: (untilMs: number) => void;
  /** Where the wait is kept; its own unless told to share one. */
  limit?: RateLimit;
}

export function createLegCache(fetchLegs: FetchLegs, options: LegCacheOptions = {}): LegCache {
  const now = options.now ?? (() => Date.now());
  const limit = options.limit ?? { until: 0 };

  /** `fetchLegs`, held back while Mapbox is rate limiting, and noting when it starts to. */
  const ask: FetchLegs = async (points, mode, signal) => {
    if (now() < limit.until) {
      throw new DirectionsError("rate_limited", "Waiting out Mapbox's rate limit");
    }
    try {
      return await fetchLegs(points, mode, signal);
    } catch (err) {
      if (err instanceof DirectionsError && err.kind === "rate_limited") {
        const asked = (err.retryAfterSeconds ?? 0) * 1000;
        limit.until = now() + Math.max(MIN_LIMIT_WAIT_MS, asked);
        options.onLimited?.(limit.until);
      }
      throw err;
    }
  };

  const kept = new Map<string, DirectionsLeg>();
  const flying = new Map<string, Flight>();
  /** Legs Mapbox has no route for. They are drawn as estimates and not asked for again. */
  const noRoute = new Set<string>();

  const keep = (key: string, leg: DirectionsLeg) => {
    kept.delete(key);
    kept.set(key, leg);
    if (kept.size > MAX_KEPT) {
      const oldest = kept.keys().next();
      if (!oldest.done) kept.delete(oldest.value);
    }
  };

  /** Stops a request nobody wants, and lets go of its legs at once so the next caller asks afresh. */
  const cancel = (flight: Flight) => {
    for (const key of flight.keys) if (flying.get(key) === flight) flying.delete(key);
    flight.controller.abort();
  };

  /**
   * Asks for each leg on its own, after Mapbox found no route for them
   * together: one leg with no way through must not cost the others their
   * street routes. The one that has none is remembered, so it is not asked for
   * on every look.
   */
  const oneByOne = async (
    legs: readonly (readonly [Coord, Coord])[],
    mode: TravelMode,
    signal: AbortSignal,
  ): Promise<DirectionsFailure | undefined> => {
    for (const [from, to] of legs) {
      const key = legKey(from, to, mode);
      try {
        const [leg] = await ask([from, to], mode, signal);
        keep(key, leg);
      } catch (err) {
        const why = failureOf(err);
        if (why !== "no_route") return why;
        if (noRoute.size >= MAX_KEPT) noRoute.clear();
        noRoute.add(key);
      }
    }
    return undefined;
  };

  /**
   * One request for every missing leg. Legs that are not neighbours are
   * strung into the same request: Mapbox also routes the stretch between
   * them, which is a real answer for that pair and is kept like any other.
   */
  const launch = (points: readonly Coord[], missing: number[], mode: TravelMode): Flight => {
    const asked: Coord[] = [];
    let lastIndex = -1;
    for (const i of missing) {
      if (lastIndex !== i) asked.push(points[i]);
      asked.push(points[i + 1]);
      lastIndex = i + 1;
    }
    const keys = asked.slice(1).map((to, i) => legKey(asked[i], to, mode));
    const controller = new AbortController();

    const work = async (): Promise<DirectionsFailure | undefined> => {
      try {
        const legs = await ask(asked, mode, controller.signal);
        if (legs.length !== keys.length) return "bad_response";
        legs.forEach((leg, i) => keep(keys[i], leg));
        return undefined;
      } catch (err) {
        const why = failureOf(err);
        if (why !== "no_route") return why;
        if (keys.length === 1) {
          noRoute.add(keys[0]);
          return undefined;
        }
        return oneByOne(
          missing.map((i) => [points[i], points[i + 1]] as const),
          mode,
          controller.signal,
        );
      }
    };

    const flight: Flight = {
      controller,
      keys,
      waiters: 0,
      settled: false,
      done: Promise.resolve(undefined),
    };
    flight.done = work().finally(() => {
      flight.settled = true;
      for (const key of keys) if (flying.get(key) === flight) flying.delete(key);
    });
    // A leg already on its way under another request stays with that one.
    for (const key of keys) if (!flying.has(key)) flying.set(key, flight);
    return flight;
  };

  const route = (
    points: readonly Coord[],
    mode: TravelMode,
    signal?: AbortSignal,
  ): Promise<RouteLeg[]> => {
    if (signal?.aborted) return Promise.reject(aborted());
    if (points.length < 2) return Promise.resolve([]);

    const keys = points.slice(1).map((to, i) => legKey(points[i], to, mode));
    const joined = new Map<string, Flight>();
    const missing: number[] = [];
    const seen = new Set<string>();
    keys.forEach((key, i) => {
      if (kept.has(key) || noRoute.has(key) || seen.has(key)) return;
      seen.add(key);
      const flight = flying.get(key);
      if (flight) joined.set(key, flight);
      else missing.push(i);
    });
    if (missing.length > 0) {
      const flight = launch(points, missing, mode);
      for (const i of missing) joined.set(keys[i], flight);
    }
    const flights = [...new Set(joined.values())];
    for (const f of flights) f.waiters++;

    return new Promise<RouteLeg[]>((resolve, reject) => {
      let over = false;
      const onAbort = () => {
        if (over) return;
        over = true;
        // The request goes on for as long as someone else still wants it.
        for (const f of flights) {
          f.waiters--;
          if (f.waiters === 0 && !f.settled) cancel(f);
        }
        reject(aborted());
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      void Promise.all(flights.map((f) => f.done)).then((failures) => {
        if (over) return;
        over = true;
        signal?.removeEventListener("abort", onAbort);
        // Only `clear()` cancels a request somebody is still waiting on.
        if (failures.includes("aborted")) {
          reject(aborted());
          return;
        }
        const whyNot = new Map(flights.map((f, i) => [f, failures[i]]));
        resolve(
          keys.map((key, i): RouteLeg => {
            const from = points[i];
            const to = points[i + 1];
            const real = kept.get(key);
            if (real) return { ...real, from, to, mode, estimate: false };
            if (noRoute.has(key)) return estimateLeg(from, to, mode, "no_route");
            const flight = joined.get(key);
            return estimateLeg(from, to, mode, (flight && whyNot.get(flight)) ?? "bad_response");
          }),
        );
      });
    });
  };

  return {
    route,
    peek: (from, to, mode) => kept.get(legKey(from, to, mode)),
    clear: () => {
      kept.clear();
      noRoute.clear();
      for (const flight of new Set(flying.values())) cancel(flight);
    },
  };
}

export interface RouteTotal {
  meters: number;
  seconds: number;
  /** True when any leg is an estimate: show the time with "~". */
  estimate: boolean;
}

export const sumLegs = (legs: readonly RouteLeg[]): RouteTotal => ({
  meters: legs.reduce((sum, l) => sum + l.meters, 0),
  seconds: legs.reduce((sum, l) => sum + l.seconds, 0),
  estimate: legs.some((l) => l.estimate),
});

/**
 * The routes for modes that are not drawn (their totals are shown), one mode
 * at a time so a day never costs more than one request at once. Stops quietly
 * when aborted.
 *
 * The caller says which modes: all but the selected one when the day's stops
 * or their order changed, none when the traveller merely moved.
 */
export async function loadOtherRoutes(
  cache: LegCache,
  points: readonly Coord[],
  modes: readonly TravelMode[],
  onRoute: (mode: TravelMode, legs: RouteLeg[]) => void,
  signal?: AbortSignal,
): Promise<void> {
  for (const mode of modes) {
    try {
      onRoute(mode, await cache.route(points, mode, signal));
    } catch (err) {
      if (isAborted(err)) return;
      throw err;
    }
  }
}

/** How far the traveller moves before the first leg is worked out again. */
export const REFETCH_AFTER_METERS = 75;

/** The first leg is worked out again at most this often, however fast the traveller moves. */
export const REFETCH_EVERY_MS = 30_000;

/** Where "my location" counts as being, for routing, and since when. */
export interface StartAnchor {
  at: Coord;
  /** When the first leg was last worked out from here (ms). */
  since: number;
}

/**
 * Where "my location" counts as being, for routing. It stays where the first
 * leg was last computed until the traveller is 75 m from there, and for at
 * least 30 s: walking does not ask for a new first leg on every fix, and
 * driving does not ask for one every few seconds. The other legs never change
 * with it, so they come from the cache.
 *
 * `retryInMs` is set when the traveller has gone far enough but the 30 s are
 * not over: look again then, because no new fix may come (they stopped).
 */
export function nextAnchor(
  last: StartAnchor | undefined,
  fix: Coord,
  now: number,
): { anchor: StartAnchor; retryInMs?: number } {
  if (!last) return { anchor: { at: fix, since: now } };
  if (distanceKm(last.at, fix) * 1000 < REFETCH_AFTER_METERS) return { anchor: last };
  const wait = last.since + REFETCH_EVERY_MS - now;
  if (wait > 0) return { anchor: last, retryInMs: wait };
  return { anchor: { at: fix, since: now } };
}

export interface DrawnLeg extends RouteLeg {
  /** The stop this leg arrives at. */
  toStopId?: string;
  dashed: boolean;
  /** Set for a leg to a stop whose position is doubted. */
  label?: string;
}

export const DOUBTFUL_LABEL = "Couldn't check position";

/** Each leg with how it is drawn: dashed when estimated or when it ends at a doubtful stop. */
export function drawLegs(route: readonly RoutePoint[], legs: readonly RouteLeg[]): DrawnLeg[] {
  return legs.map((leg, i) => {
    const to = route.at(i + 1);
    const doubtful = to?.doubtful ?? false;
    return {
      ...leg,
      toStopId: to?.stopId,
      dashed: leg.estimate || doubtful,
      label: doubtful ? DOUBTFUL_LABEL : undefined,
    };
  });
}
