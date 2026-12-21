/* ============================================================
   The live day: one day of a trip as a map and a list of stops.

   These are the shapes the screen draws. They are built from the
   trip by day-model.ts and know nothing about Solid or the DOM.
   ============================================================ */

import type { Coord } from "@/lib/itinerary/geo";
import type { TripStop } from "@/lib/api/trips";

export type { Coord };

/** The modes a route is drawn in. Transit is a hand-off only (maps-handoff.ts). */
export type TravelMode = "walk" | "bike" | "car";

export const TRAVEL_MODES: readonly TravelMode[] = ["walk", "bike", "car"];

export type StopStatus = "open" | "done" | "skipped";

/** A trip stop as the server sends it. */
export type SourceStop = TripStop;

export interface LiveStop {
  id: string;
  name: string;
  /** Absent when the stop has no usable position; such a stop gets no leg. */
  position?: Coord;
  status: StopStatus;
  /** "Best order" leaves a locked stop where it is. */
  locked: boolean;
  /** It has a set time, so "Best order" leaves it where it is too. */
  timed?: boolean;
  /** The position could not be trusted: see `isDoubtful` in day-model.ts. */
  doubtful: boolean;
  city?: string;
  /** Skipped on an earlier walk, offered again by the leftovers walk. */
  comeBack?: boolean;
}

export interface LiveHotel {
  name: string;
  position: Coord;
}

export interface LiveDay {
  tripId: string;
  dayId: string;
  city?: string;
  /** In the day's order, every status included. */
  stops: LiveStop[];
  /** The trip's stay in this day's city, when it has a position. */
  hotel?: LiveHotel;
}

/** A point the route passes through; the first is the start. */
export interface RoutePoint {
  position: Coord;
  /** Set when the point is a stop of the day. */
  stopId?: string;
  doubtful: boolean;
}
