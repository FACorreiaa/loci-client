/* ============================================================
   Where the day's route starts.

   The traveller can pick a start; until they do, a default is
   worked out from where they are, their hotel and the day's
   stops. The policy is pure. The choice (with the travel mode)
   is kept on the device per trip day.
   ============================================================ */

import { distanceKm } from "@/lib/itinerary/geo";
import { openStops, positionOf, type RouteStart } from "./day-model";
import { TRAVEL_MODES, type Coord, type LiveDay, type TravelMode } from "./types";

/** What the traveller picked as the start. */
export type StartChoice =
  | { kind: "my_location" }
  | { kind: "hotel" }
  | { kind: "stop"; stopId: string }
  | { kind: "place"; name: string; position: Coord }
  | { kind: "map_point"; position: Coord };

/** What the device says about the traveller's position. */
export type LocationState =
  | { status: "granted"; position: Coord }
  /** Permission is there but no fix has arrived yet. */
  | { status: "locating" }
  | { status: "denied" }
  | { status: "unavailable" };

/**
 * Why the picked start is not the one in use. The first four are about "my
 * location"; `not_found` is a hotel, stop or place that no longer resolves.
 */
export type StartFallback = "denied" | "far_away" | "locating" | "unavailable" | "not_found";

export interface ResolvedStart extends RouteStart {
  kind: StartChoice["kind"];
  name?: string;
  /** True when this is what the traveller picked, false when it is the default. */
  chosen: boolean;
  /** Set when the traveller picked something else and it could not be used. */
  fallback?: StartFallback;
}

/** Further than this from every stop, "my location" is not a sensible start. */
export const MAX_START_DISTANCE_KM = 30;

/** "My location" as a start, or the reason it cannot be one. */
function fromLocation(day: LiveDay, location: LocationState): Coord | StartFallback {
  if (location.status !== "granted") return location.status;
  const fix = positionOf(location.position);
  if (!fix) return "unavailable";
  const stops = day.stops.flatMap((s) => (s.position ? [s.position] : []));
  // With no stop on the map there is nothing to be far from.
  if (stops.length === 0) return fix;
  const nearest = Math.min(...stops.map((p) => distanceKm(fix, p)));
  return nearest <= MAX_START_DISTANCE_KM ? fix : "far_away";
}

/** The hotel if it has a position, else the first stop of the route. */
function hotelOrFirstStop(day: LiveDay): ResolvedStart | undefined {
  if (day.hotel) {
    return { kind: "hotel", position: day.hotel.position, name: day.hotel.name, chosen: false };
  }
  const first = openStops(day).at(0);
  if (!first) return undefined;
  return {
    kind: "stop",
    position: first.position,
    stopId: first.id,
    name: first.name,
    chosen: false,
  };
}

function defaultStart(day: LiveDay, location: LocationState): ResolvedStart | undefined {
  const mine = fromLocation(day, location);
  if (typeof mine !== "string") return { kind: "my_location", position: mine, chosen: false };
  return hotelOrFirstStop(day);
}

/** The picked start, when it can be used as it stands. */
function chosenStart(
  day: LiveDay,
  location: LocationState,
  choice: StartChoice,
): ResolvedStart | StartFallback {
  if (choice.kind === "my_location") {
    const mine = fromLocation(day, location);
    return typeof mine === "string" ? mine : { kind: "my_location", position: mine, chosen: true };
  }
  if (choice.kind === "hotel") {
    return day.hotel
      ? { kind: "hotel", position: day.hotel.position, name: day.hotel.name, chosen: true }
      : "not_found";
  }
  if (choice.kind === "stop") {
    const stop = day.stops.find((s) => s.id === choice.stopId);
    return stop?.position
      ? { kind: "stop", position: stop.position, stopId: stop.id, name: stop.name, chosen: true }
      : "not_found";
  }
  const position = positionOf(choice.position);
  if (!position) return "not_found";
  return choice.kind === "place"
    ? { kind: "place", position, name: choice.name, chosen: true }
    : { kind: "map_point", position, chosen: true };
}

/**
 * The start in use. A choice wins over the default; a choice that cannot be
 * used falls back and says why. An unusable "my location" falls back to the
 * hotel or the first stop; anything else falls back to the full default.
 * Nothing comes back when the day has nowhere to start from.
 */
export function resolveStart(
  day: LiveDay,
  location: LocationState,
  choice?: StartChoice,
): ResolvedStart | undefined {
  if (!choice) return defaultStart(day, location);
  const chosen = chosenStart(day, location, choice);
  if (typeof chosen !== "string") return chosen;
  const instead =
    choice.kind === "my_location" ? hotelOrFirstStop(day) : defaultStart(day, location);
  return instead ? { ...instead, fallback: chosen } : undefined;
}

// ---- kept on the device ----

/** What is remembered for one trip day. */
export interface StartPrefs {
  choice?: StartChoice;
  mode?: TravelMode;
}

/** The part of `localStorage` used here and by the tick outbox. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * The browser's storage, or nothing where there is none (the server render)
 * or where reaching for it throws (storage blocked).
 */
export function deviceStore(): KeyValueStore | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

const prefsKey = (tripId: string, dayId: string) => `loci.liveday.start.v1:${tripId}:${dayId}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function parseChoice(v: unknown): StartChoice | undefined {
  if (!isRecord(v)) return undefined;
  const position = isRecord(v.position) ? positionOf(v.position) : undefined;
  switch (v.kind) {
    case "my_location":
      return { kind: "my_location" };
    case "hotel":
      return { kind: "hotel" };
    case "stop":
      return typeof v.stopId === "string" && v.stopId
        ? { kind: "stop", stopId: v.stopId }
        : undefined;
    case "place":
      return position && typeof v.name === "string"
        ? { kind: "place", name: v.name, position }
        : undefined;
    case "map_point":
      return position ? { kind: "map_point", position } : undefined;
    default:
      return undefined;
  }
}

/** What was remembered for this trip day; empty when nothing usable was. */
export function loadStartPrefs(
  tripId: string,
  dayId: string,
  store: KeyValueStore | undefined = deviceStore(),
): StartPrefs {
  try {
    const raw = store?.getItem(prefsKey(tripId, dayId));
    if (raw === null || raw === undefined) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const mode = TRAVEL_MODES.find((m) => m === parsed.mode);
    return { choice: parseChoice(parsed.choice), mode };
  } catch {
    return {};
  }
}

/** Remembers the choice and mode. Losing them is harmless, so a full or blocked store is ignored. */
export function saveStartPrefs(
  tripId: string,
  dayId: string,
  prefs: StartPrefs,
  store: KeyValueStore | undefined = deviceStore(),
): void {
  try {
    if (!prefs.choice && !prefs.mode) store?.removeItem(prefsKey(tripId, dayId));
    else store?.setItem(prefsKey(tripId, dayId), JSON.stringify(prefs));
  } catch {
    // Nothing to do: the default start applies next time.
  }
}
