/* ============================================================
   Handing the day's route to Google Maps.

   A link to Google's directions with the stops still to visit.
   Google caps how many stops a link may carry, and takes one
   leg at a time for transit, so a long day opens in part and
   the link says how much of it.
   ============================================================ */

import type { StartChoice } from "./origin";
import type { Coord, RoutePoint, TravelMode } from "./types";

/** Transit is never drawn here; it exists only as a hand-off. */
export type HandoffMode = TravelMode | "transit";

/** Where the link will open. The Maps app takes as many stops as a desktop browser. */
export type MapsSurface = "mobile_browser" | "desktop" | "app";

const GOOGLE_MODE: Record<HandoffMode, string> = {
  walk: "walking",
  bike: "bicycling",
  car: "driving",
  transit: "transit",
};

/** Google's limit on stops between the start and the destination. */
export const waypointLimit = (surface: MapsSurface) => (surface === "mobile_browser" ? 3 : 9);

/** A phone or tablet browser, as far as the user agent says. */
export const mapsSurface = (userAgent: string | undefined): MapsSurface =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent ?? "") ? "mobile_browser" : "desktop";

export interface HandoffInput {
  /** The route as drawn: the start first, then the stops left to visit. */
  route: readonly RoutePoint[];
  /** What the start in use is (`ResolvedStart.kind`), not what was picked. */
  startKind: StartChoice["kind"];
  mode: HandoffMode;
  surface: MapsSurface;
}

export interface Handoff {
  url: string;
  /** How many stops the link opens, and how many the route has left. */
  stops: number;
  total: number;
  /** Set when the link opens only part of the day, e.g. "Opens the next 4 stops". */
  note?: string;
}

const place = (c: Coord) => `${Number(c.latitude.toFixed(6))},${Number(c.longitude.toFixed(6))}`;

/** The link, or nothing when there is no stop left to go to. */
export function mapsHandoff(input: HandoffInput): Handoff | undefined {
  const [start, ...stops] = input.route;
  if (stops.length === 0) return undefined;

  // Google ignores waypoints for transit, so it gets the next stop alone.
  const room = input.mode === "transit" ? 1 : waypointLimit(input.surface) + 1;
  const opened = stops.slice(0, room);
  const destination = opened[opened.length - 1];
  const waypoints = opened.slice(0, -1);

  const query = new URLSearchParams({ api: "1" });
  // Left out for "my location", so Maps starts from the device's own position.
  if (input.startKind !== "my_location") query.set("origin", place(start.position));
  query.set("destination", place(destination.position));
  if (waypoints.length > 0) {
    query.set("waypoints", waypoints.map((p) => place(p.position)).join("|"));
  }
  query.set("travelmode", GOOGLE_MODE[input.mode]);

  return {
    url: `https://www.google.com/maps/dir/?${query.toString()}`,
    stops: opened.length,
    total: stops.length,
    note:
      opened.length < stops.length
        ? opened.length === 1
          ? "Opens the next stop"
          : `Opens the next ${opened.length} stops`
        : undefined,
  };
}
