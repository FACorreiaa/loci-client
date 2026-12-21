/* ============================================================
   "Pick up where you left off": the open and skipped stops of one
   city, the city choice, and the order. Pure: the trip goes in,
   plain data comes out. No framework here.
   ============================================================ */

import type { Trip } from "@/lib/api/trips";
import { dayIdOfStop } from "@/lib/trips/progress";
import { distanceKm } from "@/lib/itinerary/geo";
import { normalizeName } from "@/lib/itinerary/trip-view";
import { cityOf, liveDayOf, positionOf, type DayModelOptions } from "./day-model";
import { MAX_ORDER_POINTS, type OrderAnswer, type OrderRequest } from "./stop-order";
import type { Coord, LiveDay, StopStatus } from "./types";

/** A fix farther than this from every leftover says nothing about the city. */
export const LEFT_CITY_RADIUS_KM = 30;

/** The id of the one day the walk draws for a city. */
export const leftDayId = (cityKey: string): string => `left:${cityKey}`;

export interface LeftoverStop {
  id: string;
  /** The stop's own day, the one ticks are sent against. */
  dayId: string;
  /** `""` is a real key: a day with no city name. */
  cityKey: string;
  cityName: string;
  skipped: boolean;
  position?: Coord;
}

export interface LeftoverCity {
  key: string;
  name: string;
  count: number;
}

const cityOfDay = (trip: Trip, day: Trip["days"][number]) => {
  const name = cityOf(trip, day);
  return { key: normalizeName(name ?? ""), name: name ?? trip.title };
};

/** The first day of the trip that is in this city: where the walk's map opens with no pin to go by. */
export function firstDayOfCity(trip: Trip, cityKey: string): Trip["days"][number] | undefined {
  return trip.days.find((d) => cityOfDay(trip, d).key === cityKey);
}

/**
 * Open and skipped stops, in trip order: day number, then order index.
 * `markOf` is the mark to go by, given the server's: by default the server's.
 */
export function leftoverStops(
  trip: Trip,
  markOf: (stopId: string, server: StopStatus) => StopStatus = (_, server) => server,
): LeftoverStop[] {
  const out: LeftoverStop[] = [];
  const days = [...trip.days].sort((a, b) => a.dayNumber - b.dayNumber);
  for (const day of days) {
    const city = cityOfDay(trip, day);
    for (const s of [...day.stops].sort((a, b) => a.orderIndex - b.orderIndex)) {
      const mark = markOf(s.id, s.mark ?? "open");
      if (mark === "done") continue;
      out.push({
        id: s.id,
        dayId: day.id,
        cityKey: city.key,
        cityName: city.name,
        skipped: mark === "skipped",
        position: positionOf(s),
      });
    }
  }
  return out;
}

/** Cities that still have leftovers, in trip order. */
export function leftoverCities(left: readonly LeftoverStop[]): LeftoverCity[] {
  const cities = new Map<string, LeftoverCity>();
  for (const s of left) {
    const c = cities.get(s.cityKey);
    if (c) c.count += 1;
    else cities.set(s.cityKey, { key: s.cityKey, name: s.cityName, count: 1 });
  }
  return [...cities.values()];
}

/**
 * The city to walk: the one asked for when it has leftovers, else the city of
 * the leftover nearest the fix when that is within the radius, else the first
 * in trip order.
 */
export function chooseLeftoverCity(
  left: readonly LeftoverStop[],
  opts: { asked?: string; fix?: Coord } = {},
): string | undefined {
  if (left.length === 0) return undefined;
  if (opts.asked !== undefined && left.some((s) => s.cityKey === opts.asked)) return opts.asked;
  if (opts.fix) {
    let best: { km: number; key: string } | undefined;
    for (const s of left) {
      if (!s.position) continue;
      const km = distanceKm(opts.fix, s.position);
      if (!best || km < best.km) best = { km, key: s.cityKey };
    }
    if (best && best.km <= LEFT_CITY_RADIUS_KM) return best.key;
  }
  return left[0]?.cityKey;
}

/** The city's skipped stops: the ones this walk offers again. */
export function comeBackIds(left: readonly LeftoverStop[], cityKey: string): Set<string> {
  return new Set(left.filter((s) => s.cityKey === cityKey && s.skipped).map((s) => s.id));
}

export interface LeftoverOrderPlan {
  request?: OrderRequest;
  /** Every stop of the city, in trip order. */
  tripOrder: string[];
}

export function leftoverOrderPlan(
  left: readonly LeftoverStop[],
  cityKey: string,
  origin?: Coord,
): LeftoverOrderPlan {
  const city = left.filter((s) => s.cityKey === cityKey);
  const tripOrder = city.map((s) => s.id);
  let placed = city.filter((s): s is LeftoverStop & { position: Coord } => !!s.position);
  if (placed.length < 2) return { tripOrder };
  if (placed.length > MAX_ORDER_POINTS) {
    if (origin) {
      const keep = new Set(
        [...placed]
          .sort((a, b) => distanceKm(origin, a.position) - distanceKm(origin, b.position))
          .slice(0, MAX_ORDER_POINTS)
          .map((s) => s.id),
      );
      placed = placed.filter((s) => keep.has(s.id));
    } else {
      placed = placed.slice(0, MAX_ORDER_POINTS);
    }
  }
  const request: OrderRequest = {
    points: placed.map((s) => ({ id: s.id, position: s.position, fixed: false })),
  };
  if (origin) request.origin = origin;
  return { request, tripOrder };
}

/**
 * The order to walk. An answer counts only when it holds exactly the stops
 * asked about; the stops not asked about follow, in trip order.
 */
export function leftoverOrder(plan: LeftoverOrderPlan, answer?: OrderAnswer): string[] {
  const asked = plan.request?.points.map((p) => p.id);
  if (!asked || !answer) return [...plan.tripOrder];
  const ids = answer.orderedIds;
  const same =
    ids.length === asked.length &&
    new Set(ids).size === ids.length &&
    ids.every((id) => asked.includes(id));
  if (!same) return [...plan.tripOrder];
  const led = new Set(ids);
  return [...ids, ...plan.tripOrder.filter((id) => !led.has(id))];
}

/** `cityKey` is undefined when the trip had nothing left as the walk opened. */
export interface LeftoverSession {
  tripId: string;
  cityKey: string | undefined;
  order: readonly string[];
  comeBack: ReadonlySet<string>;
}

/**
 * The walk's day: the session's stops in its order, each as its own day
 * works it out. A stop that left the trip is dropped. Undefined when the trip
 * has no day in that city.
 */
export function leftoversDayOf(
  trip: Trip,
  session: { cityKey: string; order: readonly string[] },
  opts: DayModelOptions = {},
): LiveDay | undefined {
  const days = new Map<string, LiveDay | undefined>();
  const dayOf = (dayId: string) => {
    if (!days.has(dayId)) days.set(dayId, liveDayOf(trip, dayId, opts));
    return days.get(dayId);
  };

  const stops: LiveDay["stops"] = [];
  for (const id of session.order) {
    const dayId = dayIdOfStop(trip, id);
    const stop = dayId ? dayOf(dayId)?.stops.find((s) => s.id === id) : undefined;
    if (stop) stops.push(stop);
  }

  let city: string | undefined;
  let found = false;
  let hotel: LiveDay["hotel"];
  for (const d of trip.days) {
    const c = cityOfDay(trip, d);
    if (c.key !== session.cityKey) continue;
    if (!found) city = c.name;
    found = true;
    hotel ??= dayOf(d.id)?.hotel;
    if (hotel) break;
  }
  if (!found) return undefined;

  return { tripId: trip.id, dayId: leftDayId(session.cityKey), city, stops, hotel };
}

/**
 * What a stop shows in the walk: one skipped earlier is offered again as open,
 * until "Not now" folds it. Done stays done.
 */
export function leftoverStatus(shown: StopStatus, comeBack: boolean, notNow: boolean): StopStatus {
  if (shown === "skipped" && comeBack && !notNow) return "open";
  return shown;
}

/** The close of a city's walk, or nothing while a stop is open. */
export function leftoverEnd(i: {
  cityName: string;
  statuses: readonly StopStatus[];
  others: readonly LeftoverCity[];
}): { title: string; next?: LeftoverCity } | undefined {
  // No stops is no close: `[].every()` is true, and that is not "All seen".
  if (i.statuses.length === 0 || i.statuses.includes("open")) return undefined;
  const title = i.statuses.every((s) => s === "done")
    ? `All seen in ${i.cityName}`
    : `Done for now in ${i.cityName}`;
  const next = i.others[0];
  return next ? { title, next } : { title };
}
