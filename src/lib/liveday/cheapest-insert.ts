/* ============================================================
   Where a new place costs a day the least.

   "Add to trip" offers each day with what the place would add to
   its walk: the place goes after the stop where the detour is
   smallest, measured in straight lines like the day screen's own
   estimates. Only the stops still to do count, as on the route.

   A place can go after any stop on the route, the last one
   included, which AddStop says in one call (after_stop_id). It
   never goes first: that would take a second call.
   ============================================================ */

import type { TripStop } from "@/lib/api/trips";
import { estimateSeconds, positionOf } from "./estimate";

export interface Insertion {
  /** The stop the place goes right after. */
  afterStopId: string;
  /** What it adds to the day's walk, in seconds; never below zero. */
  seconds: number;
}

/** What a stop needs to be weighed: a trip's stop, or the day screen's. */
type InsertStop = Pick<TripStop, "id" | "orderIndex" | "latitude" | "longitude" | "mark">;
type DayStops = { stops: readonly InsertStop[] };

const onRoute = (s: InsertStop) => s.mark !== "done" && s.mark !== "skipped";

/**
 * The cheapest place for `place` on `day`, or nothing when the place has no
 * position or no stop still to do has one.
 */
export function cheapestInsert(
  day: DayStops,
  place: { latitude?: number; longitude?: number },
): Insertion | undefined {
  const at = positionOf(place);
  if (!at) return undefined;
  const route = [...day.stops]
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .filter(onRoute)
    .flatMap((s) => {
      const position = positionOf(s);
      return position ? [{ id: s.id, position }] : [];
    });
  let best: Insertion | undefined;
  for (const [i, stop] of route.entries()) {
    const next = route[i + 1];
    const seconds =
      estimateSeconds(stop.position, at, "walk") +
      (next
        ? estimateSeconds(at, next.position, "walk") -
          estimateSeconds(stop.position, next.position, "walk")
        : 0);
    if (!best || seconds < best.seconds) best = { afterStopId: stop.id, seconds };
  }
  return best && { ...best, seconds: Math.max(0, best.seconds) };
}

/** "~6 min", never below one minute. */
export const extraMinutes = (seconds: number) => `~${Math.max(1, Math.round(seconds / 60))} min`;
