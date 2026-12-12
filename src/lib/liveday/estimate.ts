/* ============================================================
   Straight-line estimates, shared.

   The day screen draws a leg it could not fetch as a straight
   line with a guessed time; the add-to-trip picker guesses what
   a place would add to each day. Both use these numbers, so the
   two never disagree about the same walk. Kept apart from the
   route code so a place card's picker does not carry it.
   ============================================================ */

import { distanceKm, type Coord } from "@/lib/itinerary/geo";
import type { TravelMode } from "./types";

/** Streets are longer than the straight line between their ends. */
export const DETOUR = 1.3;
export const METRES_PER_SECOND: Record<TravelMode, number> = { walk: 1.3, bike: 4.2, car: 7 };

/** A usable position, or nothing. 0,0 means "no position", never a pin. */
export function positionOf(p: { latitude?: number; longitude?: number }): Coord | undefined {
  const { latitude, longitude } = p;
  if (typeof latitude !== "number" || typeof longitude !== "number") return undefined;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return undefined;
  if (latitude === 0 && longitude === 0) return undefined;
  return { latitude, longitude };
}

/** The streets between two points, guessed from the straight line. */
export const estimateMeters = (from: Coord, to: Coord) => distanceKm(from, to) * 1000 * DETOUR;

/** How long that takes in `mode`, in seconds. */
export const estimateSeconds = (from: Coord, to: Coord, mode: TravelMode) =>
  estimateMeters(from, to) / METRES_PER_SECOND[mode];
