/* The live day's words: times, distances, pin letters and the reasons a start fell back. */

import type { StartFallback } from "@/lib/liveday/origin";
import type { TravelMode } from "@/lib/liveday/types";

/** "8 min", "1 h 5 min". An estimate is said with "~". */
export function formatTime(seconds: number, estimate = false): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const text =
    minutes < 60
      ? `${minutes} min`
      : minutes % 60 === 0
        ? `${minutes / 60} h`
        : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return estimate ? `~${text}` : text;
}

/** The same, short enough for a mode tab: "8 min", "2h 30". */
export function formatTimeShort(seconds: number, estimate = false): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const text =
    minutes < 60
      ? `${minutes} min`
      : `${Math.floor(minutes / 60)}h${minutes % 60 === 0 ? "" : ` ${String(minutes % 60).padStart(2, "0")}`}`;
  return estimate ? `~${text}` : text;
}

/** "350 m", "1.2 km", "14 km". */
export function formatDistance(meters: number): string {
  if (meters < 950) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  const km = meters / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

/** A, B, … Z, then 27, 28, …: the same on the row and on its pin. */
export const pinLabel = (index: number): string =>
  index < 26 ? String.fromCharCode(65 + index) : String(index + 1);

export const MODE_LABEL: Record<TravelMode, string> = { walk: "Walk", bike: "Bike", car: "Car" };

/** Why the route does not start where the traveller asked, in a sentence. */
export function fallbackMessage(why: StartFallback, startName: string): string {
  switch (why) {
    case "denied":
      return `Location is off for this site, so the route starts at ${startName}.`;
    case "far_away":
      return `You're far from today's stops, so the route starts at ${startName}.`;
    case "locating":
      return `Finding you. The route starts at ${startName} for now.`;
    case "unavailable":
      return `We can't see where you are, so the route starts at ${startName}.`;
    default:
      return `That start is no longer on this day, so the route starts at ${startName}.`;
  }
}

/** ARIA states are the words "true" and "false", never a bare attribute. */
export const aria = (on: boolean): "true" | "false" => (on ? "true" : "false");
