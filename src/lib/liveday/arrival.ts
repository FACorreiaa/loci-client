/* ============================================================
   Noticing that the traveller has reached a stop.

   Arrival only ever OFFERS: "You're at X. Done?". Nothing here
   marks a stop. A stop is offered when two accurate fixes in a
   row put the traveller within 40 m of its pin (25 m when the
   pin's position is doubted). "Not yet" keeps the offer away
   for that stop until the screen is opened again.

   Pure state machine: fixes go in, the stop to offer comes out.
   ============================================================ */

import { distanceKm } from "@/lib/itinerary/geo";
import type { Coord, LiveStop } from "./types";

export const ARRIVAL_RADIUS_M = 40;
export const DOUBTFUL_ARRIVAL_RADIUS_M = 25;
/** A fix that claims to be no further off than this counts as accurate. */
export const ACCURATE_FIX_M = 30;
/** How many accurate fixes in a row must agree. */
export const FIXES_NEEDED = 2;

export interface Fix extends Coord {
  /** The radius the device claims, in metres. Absent means unknown, which is not accurate. */
  accuracy?: number;
}

export interface ArrivalState {
  /** The stop the last accurate fixes were at, and how many in a row. */
  near?: { stopId: string; fixes: number };
  /** Stops the traveller said "Not yet" to. */
  dismissed: readonly string[];
}

export const noArrival = (): ArrivalState => ({ dismissed: [] });

const radiusOf = (stop: LiveStop) => (stop.doubtful ? DOUBTFUL_ARRIVAL_RADIUS_M : ARRIVAL_RADIUS_M);

/** The closest open stop the fix is inside the radius of, leaving out the dismissed ones. */
function stopAt(
  stops: readonly LiveStop[],
  fix: Fix,
  dismissed: readonly string[],
): LiveStop | undefined {
  let best: { stop: LiveStop; meters: number } | undefined;
  for (const stop of stops) {
    if (stop.status !== "open" || !stop.position || dismissed.includes(stop.id)) continue;
    const meters = distanceKm(fix, stop.position) * 1000;
    if (meters > radiusOf(stop)) continue;
    if (!best || meters < best.meters) best = { stop, meters };
  }
  return best?.stop;
}

/**
 * The state after a new fix. An inaccurate fix proves nothing either way and
 * breaks the run, so the two fixes that count really are in a row.
 */
export function onFix(state: ArrivalState, stops: readonly LiveStop[], fix: Fix): ArrivalState {
  const accurate = typeof fix.accuracy === "number" && fix.accuracy <= ACCURATE_FIX_M;
  const at = accurate ? stopAt(stops, fix, state.dismissed) : undefined;
  if (!at) return state.near ? { dismissed: state.dismissed } : state;
  const fixes = state.near?.stopId === at.id ? state.near.fixes + 1 : 1;
  return { dismissed: state.dismissed, near: { stopId: at.id, fixes } };
}

/** The stop to offer as reached, or nothing. Never a stop that is done, gone or dismissed. */
export function arrivalOffer(
  state: ArrivalState,
  stops: readonly LiveStop[],
): LiveStop | undefined {
  const near = state.near;
  if (!near || near.fixes < FIXES_NEEDED || state.dismissed.includes(near.stopId)) return undefined;
  const stop = stops.find((s) => s.id === near.stopId);
  return stop?.status === "open" ? stop : undefined;
}

/** "Not yet": the offer stays away for this stop. */
export const dismissArrival = (state: ArrivalState, stopId: string): ArrivalState => ({
  near: state.near,
  dismissed: state.dismissed.includes(stopId) ? state.dismissed : [...state.dismissed, stopId],
});
