/* ============================================================
   A trip day as the live day screen draws it, and the route
   through it. Pure: the trip goes in, plain data comes out.
   ============================================================ */

import type { Trip, TripDay } from "@/lib/api/trips";
import { normalizeName } from "@/lib/itinerary/trip-view";
import type { Coord, LiveDay, LiveHotel, LiveStop, RoutePoint, SourceStop } from "./types";

export interface DayModelOptions {
  /**
   * True when the map check moved the stop's place far from where it was.
   * Nothing the server sends today says so, so the caller supplies it when
   * it can; left out, only NOT_FOUND makes a stop doubtful.
   */
  movedFar?: (stop: SourceStop) => boolean;
}

/** A usable position, or nothing. 0,0 means "no position", never a pin. */
export function positionOf(p: { latitude?: number; longitude?: number }): Coord | undefined {
  const { latitude, longitude } = p;
  if (typeof latitude !== "number" || typeof longitude !== "number") return undefined;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return undefined;
  if (latitude === 0 && longitude === 0) return undefined;
  return { latitude, longitude };
}

const cityOf = (trip: Trip, day: TripDay) => day.cityName || trip.cityName || undefined;

const isLocked = (stop: SourceStop) => stop.locked === true;

/**
 * A stop's position is doubted only when the map could not confirm it AND the
 * map demonstrably covers its city. The server's map covers Portugal and
 * Spain alone and answers NOT_FOUND for every stop elsewhere, so without the
 * second condition whole cities would be flagged.
 */
export function isDoubtful(unconfirmed: boolean, cityHasCheckedStop: boolean): boolean {
  return unconfirmed && cityHasCheckedStop;
}

/** The day with this id as the screen draws it, or nothing when the trip has no such day. */
export function liveDayOf(
  trip: Trip,
  dayId: string,
  opts: DayModelOptions = {},
): LiveDay | undefined {
  const day = trip.days.find((d) => d.id === dayId);
  if (!day) return undefined;
  const city = cityOf(trip, day);
  const cityKey = normalizeName(city ?? "");

  // Checked stops anywhere in the same city count, not only on this day.
  const checkedIds = new Set<string>();
  for (const d of trip.days) {
    if (normalizeName(cityOf(trip, d) ?? "") !== cityKey) continue;
    for (const s of d.stops) if (s.check?.status === "checked") checkedIds.add(s.id);
  }

  const ordered: SourceStop[] = [...day.stops].sort((a, b) => a.orderIndex - b.orderIndex);
  const stops: LiveStop[] = ordered.map((s) => {
    const unconfirmed = s.check?.status === "not_found" || opts.movedFar?.(s) === true;
    const others = checkedIds.size - (checkedIds.has(s.id) ? 1 : 0);
    return {
      id: s.id,
      name: s.name,
      position: positionOf(s),
      status: s.mark ?? "open",
      locked: isLocked(s),
      timed: typeof s.startMinute === "number",
      doubtful: isDoubtful(unconfirmed, others > 0),
      city,
    };
  });

  return { tripId: trip.id, dayId: day.id, city, stops, hotel: hotelOf(trip, cityKey) };
}

function hotelOf(trip: Trip, cityKey: string): LiveHotel | undefined {
  for (const stay of trip.stays ?? []) {
    if (normalizeName(stay.cityName || trip.cityName || "") !== cityKey) continue;
    const position = positionOf(stay);
    if (position) return { name: stay.name, position };
  }
  return undefined;
}

/** The stops the route visits: open, with a position, in the day's order. */
export const openStops = (day: LiveDay): (LiveStop & { position: Coord })[] =>
  day.stops.filter(
    (s): s is LiveStop & { position: Coord } => s.status === "open" && s.position !== undefined,
  );

/** Where a route begins: a position, and the stop it is when it is one. */
export interface RouteStart {
  position: Coord;
  stopId?: string;
}

/**
 * The route: the start, then every open stop with a position, in the day's
 * order. Done and skipped stops and stops without a position are left out, so
 * the route joins their neighbours. A start that is one of the stops is not
 * visited a second time. No start means no route; a start with nothing left
 * to visit is a single point and has no legs.
 */
export function routeOf(day: LiveDay, start: RouteStart | undefined): RoutePoint[] {
  if (!start) return [];
  const first: RoutePoint = {
    position: start.position,
    stopId: start.stopId,
    doubtful: day.stops.find((s) => s.id === start.stopId)?.doubtful ?? false,
  };
  const rest = openStops(day)
    .filter((s) => s.id !== start.stopId)
    .map((s): RoutePoint => ({ position: s.position, stopId: s.id, doubtful: s.doubtful }));
  return [first, ...rest];
}
