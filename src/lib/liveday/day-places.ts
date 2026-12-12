/* ============================================================
   The search's other places, for the day map.

   A trip comes out of a search that found more than the plan:
   restaurants and bars beside the itinerary, the city's other
   sights, and hotels when the traveller searched for them. The
   day screen can draw them around the day ("Food & sights"), so
   one can be added where it costs the walk least, or a hotel can
   become where the day starts.
   ============================================================ */

import { distanceKm, type Coord } from "@/lib/itinerary/geo";
import { normalizeName } from "@/lib/itinerary/trip-view";
import { positionOf } from "./estimate";
import type { LiveDay } from "./types";

export type DayPlaceKind = "food" | "sight" | "hotel";

export interface DayPlace {
  /** Unique among the places; the place's id when it has one. */
  id: string;
  /** The place behind it on the server, when there is one. */
  poiId?: string;
  name: string;
  kind: DayPlaceKind;
  position: Coord;
  address?: string;
}

/** Places further than this from every point of the day are another day's. */
const NEAR_KM = 5;
/** Enough to choose from without burying the day's own pins. */
const MAX_SHOWN = 40;

interface Found {
  id?: string;
  name?: string;
  latitude?: number;
  longitude?: number;
  address?: string;
}

/** The lists a search answer of any kind may carry. */
interface FoundIn {
  restaurants?: readonly Found[];
  bars?: readonly Found[];
  hotels?: readonly Found[];
  activities?: readonly Found[];
  points_of_interest?: readonly Found[];
  itinerary_response?: { restaurants?: readonly Found[]; bars?: readonly Found[] };
}

/** Every place a search answer holds besides its plan, each once. */
export function placesFromCityResponse(res: FoundIn | null | undefined): DayPlace[] {
  if (!res) return [];
  const groups: [DayPlaceKind, readonly Found[] | undefined][] = [
    ["food", res.restaurants],
    ["food", res.bars],
    ["food", res.itinerary_response?.restaurants],
    ["food", res.itinerary_response?.bars],
    ["hotel", res.hotels],
    ["sight", res.activities],
    ["sight", res.points_of_interest],
  ];
  const seen = new Set<string>();
  const out: DayPlace[] = [];
  for (const [kind, list] of groups) {
    for (const p of list ?? []) {
      const name = p.name?.trim();
      const position = positionOf(p);
      if (!name || !position) continue;
      const key = normalizeName(name);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: p.id || `${kind}:${key}`,
        poiId: p.id || undefined,
        name,
        kind,
        position,
        address: p.address || undefined,
      });
    }
  }
  return out;
}

/**
 * The places worth drawing on `day`: near one of its stops or its hotel, and
 * neither on it nor named in `onTrip` (the trip's other stops). Nearest
 * first, a few dozen at most.
 */
export function placesNear(
  places: readonly DayPlace[],
  day: LiveDay,
  onTrip: readonly string[] = [],
): DayPlace[] {
  const anchors = [
    ...day.stops.flatMap((s) => (s.position ? [s.position] : [])),
    ...(day.hotel ? [day.hotel.position] : []),
  ];
  if (anchors.length === 0) return [];
  const onDay = new Set([...day.stops.map((s) => s.name), ...onTrip].map(normalizeName));
  const hotel = day.hotel && normalizeName(day.hotel.name);
  return places
    .flatMap((p) => {
      const key = normalizeName(p.name);
      if (onDay.has(key) || key === hotel) return [];
      const km = Math.min(...anchors.map((a) => distanceKm(a, p.position)));
      return km <= NEAR_KM ? [{ p, km }] : [];
    })
    .sort((a, b) => a.km - b.km)
    .slice(0, MAX_SHOWN)
    .map(({ p }) => p);
}
