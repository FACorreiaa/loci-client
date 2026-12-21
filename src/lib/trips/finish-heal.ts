import { logger } from "~/lib/logger";
import type { Trip } from "~/lib/api/trips";
import { unstampedDays } from "./progress";

export interface FinishHealDeps {
  completeDay(i: {
    tripId: string;
    dayId: string;
    stopsDone: number;
  }): Promise<{ tripCompleted: boolean; points: number }>;
  onFinished(trip: Trip, points: number): void;
  /** Read the trip again: a day, and maybe the trip, is stamped now. */
  reread(tripId: string): void;
}

/**
 * A trip whose stops were all ticked before the server stamped days has no
 * finish. Ask for each unstamped day once. Each trip id is healed at most once
 * for the life of the returned function; a failed call ends the run.
 */
export function createFinishHeal(deps: FinishHealDeps): (trip: Trip) => Promise<void> {
  const tried = new Set<string>();
  return async (trip) => {
    if (tried.has(trip.id)) return;
    const days = unstampedDays(trip);
    if (days.length === 0) return;
    tried.add(trip.id);
    let finished = false;
    let points = 0;
    try {
      for (const dayId of days) {
        // Always 0. The server judges a marked day by its own marks, but takes
        // the count at its word on a day with none, so a stale copy here could
        // stamp a day whose stops were all reopened elsewhere.
        const res = await deps.completeDay({ tripId: trip.id, dayId, stopsDone: 0 });
        if (res.tripCompleted) {
          finished = true;
          points += res.points;
        }
      }
    } catch (err) {
      logger.warn("trip finish heal failed", { err });
      return;
    }
    if (finished) deps.onFinished(trip, points);
    deps.reread(trip.id);
  };
}
