// Which trip the dashboard puts first, and the words around it.
import type { Trip } from "~/lib/api/trips";
import type { TripTracking } from "~/lib/api/trip-capability";
import { formatTripDates, parseTripDate } from "~/lib/trip-format";

type Dated = Pick<Trip, "days">;

export interface NextTrip {
  trip: Trip;
  /**
   * `upcoming`: ahead or underway. `latest-kept`: the newest kept trip, on a server that
   * tracks keeping. `latest-updated`: the most recently touched trip, on one that does not.
   * `pick-up`: nothing is ahead, and an unfinished trip has stops seen and stops left.
   */
  kind: "upcoming" | "pick-up" | "latest-kept" | "latest-updated";
}

export const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());

const dayDates = (trip: Dated): Date[] =>
  trip.days.map((d) => parseTripDate(d.date)).filter((d): d is Date => d !== undefined);

export const tripStartDate = (trip: Dated): Date | undefined => {
  const dates = dayDates(trip);
  if (dates.length === 0) return undefined;
  return new Date(Math.min(...dates.map((d) => d.getTime())));
};

export const tripEndDate = (trip: Dated): Date | undefined => {
  const dates = dayDates(trip);
  if (dates.length === 0) return undefined;
  return new Date(Math.max(...dates.map((d) => d.getTime())));
};

const MS_PER_DAY = 86_400_000;

/** Calendar days from `now` to the trip's first day. Negative while underway. */
export const daysUntil = (trip: Dated, now: Date): number | undefined => {
  const start = tripStartDate(trip);
  if (!start) return undefined;
  return Math.round((startOfDay(start).getTime() - startOfDay(now).getTime()) / MS_PER_DAY);
};

export const untilLabel = (days: number | undefined): string | undefined => {
  if (days === undefined) return undefined;
  if (days < 0) return "underway";
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `in ${days} days`;
};

const savedAtMs = (trip: Trip): number => {
  const t = trip.savedAt ? new Date(trip.savedAt).getTime() : Number.NaN;
  return Number.isNaN(t) ? 0 : t;
};

const updatedAtMs = (trip: Trip): number => {
  const t = new Date(trip.updatedAt || trip.createdAt).getTime();
  return Number.isNaN(t) ? 0 : t;
};

/** `walked` leaves out ticks marked seen from history: they say nothing of this trip being walked. */
const stopCounts = (trip: Pick<Trip, "days">): { walked: number; left: number } => {
  let walked = 0;
  let left = 0;
  for (const day of trip.days)
    for (const s of day.stops) {
      if (s.mark !== "done") left++;
      else if (!s.fromHistory) walked++;
    }
  return { walked, left };
};

/** Stops not yet seen (open or skipped), as `progressOf` counts them. */
export const stopsLeft = (trip: Pick<Trip, "days">): number => stopCounts(trip).left;

/** When the latest stop was ticked done on this trip (not marked seen from history); 0 when none was. */
export const lastTickedMs = (trip: Pick<Trip, "days">): number => {
  let latest = 0;
  for (const day of trip.days) {
    for (const s of day.stops) {
      if (s.mark !== "done" || s.fromHistory || !s.statusAt) continue;
      const t = Date.parse(s.statusAt);
      if (!Number.isNaN(t) && t > latest) latest = t;
    }
  }
  return latest;
};

/**
 * The trip that belongs at the top: the soonest one that has not ended yet,
 * else the newest kept trip on a server that tracks keeping (none when everything is a
 * draft), else the most recently touched. Undated trips only win when nothing is dated.
 * With trip progress on, between the first two: the own, unfinished trip ticked most recently
 * that still has stops left (a finished trip never takes it, even with skipped stops).
 */
export const pickNextTrip = (
  trips: Trip[],
  now: Date,
  tracking: TripTracking,
  opts?: { progress?: boolean },
): NextTrip | undefined => {
  if (trips.length === 0) return undefined;
  const today = startOfDay(now).getTime();

  const ahead = trips
    .map((trip) => ({ trip, start: tripStartDate(trip), end: tripEndDate(trip) }))
    .filter((t): t is { trip: Trip; start: Date; end: Date } => !!t.start && !!t.end)
    .filter((t) => startOfDay(t.end).getTime() >= today)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  if (ahead.length > 0) return { trip: ahead[0].trip, kind: "upcoming" };

  if (opts?.progress) {
    const picked = trips
      .filter((t) => t.savedAt && !t.owner && !t.finishedAt)
      .filter((t) => {
        const c = stopCounts(t);
        return c.walked > 0 && c.left > 0;
      })
      .sort((a, b) => lastTickedMs(b) - lastTickedMs(a) || updatedAtMs(b) - updatedAtMs(a))[0];
    if (picked) return { trip: picked, kind: "pick-up" };
  }

  if (tracking === "new") {
    // Own trips only: a shared trip carries its owner.
    const kept = trips
      .filter((t) => t.savedAt && !t.owner && savedAtMs(t) > 0)
      .sort((a, b) => savedAtMs(b) - savedAtMs(a))[0];
    return kept ? { trip: kept, kind: "latest-kept" } : undefined;
  }

  const latest = [...trips].sort((a, b) => updatedAtMs(b) - updatedAtMs(a))[0];
  return { trip: latest, kind: "latest-updated" };
};

export const tripDateRange = (trip: Dated): string | undefined => formatTripDates(trip.days);

/** Where the trip is, for a forecast: the first day that carries a city position. */
export const tripCoords = (trip: Dated): { lat: number; lon: number } | undefined => {
  const day = trip.days.find((d) => typeof d.cityLat === "number" && typeof d.cityLon === "number");
  return day ? { lat: day.cityLat!, lon: day.cityLon! } : undefined;
};

export const tripStopCount = (trip: Dated): number =>
  trip.days.reduce((n, d) => n + d.stops.length, 0);

/** Every other trip, newest first, for the "other routes" list. */
export const otherTrips = (trips: Trip[], excludeId: string | undefined, limit = 4): Trip[] =>
  trips
    .filter((t) => t.id !== excludeId)
    .sort((a, b) => updatedAtMs(b) - updatedAtMs(a))
    .slice(0, limit);
