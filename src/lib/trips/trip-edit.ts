// What the "edited trip" card shows, worked out from the server's TripEditPayload.
// Pure: no store, no network. A payload and a TripEditView carry bigints, so
// neither may go onto a StreamingSession or into storage.
import { mapTrip, type Trip } from "~/lib/api/trips";
import type { TripEditPayload } from "~/lib/streaming/chatStream";

export type TripEditState = "applied" | "unchanged" | "not_found" | "failed";

export interface EditedStop {
  id: string;
  name: string;
  dayNumber: number;
}

/** A place the server could not find. Not the proto's UnresolvedPlace. */
export interface UnresolvedLine {
  query: string;
  cityName: string;
  dayNumber: number;
}

export interface TripEditView {
  key: string;
  tripId: string;
  tripTitle?: string;
  state: TripEditState;
  summary: string;
  added: EditedStop[];
  changed: EditedStop[];
  unresolved: UnresolvedLine[];
  awaitsOwner: boolean;
  priorVersion: bigint;
  appliedVersion: bigint;
  canUndo: boolean;
  trip?: Trip;
}

export const EDIT_FAILED_MESSAGE = "I couldn't work that change out. Nothing was changed.";

function stateOf(edit: TripEditPayload, summary: string): TripEditState {
  if (edit.priorVersion !== edit.appliedVersion) return "applied";
  if (edit.unresolved.length > 0) return "not_found";
  return summary ? "unchanged" : "failed";
}

function stopsOf(ids: string[], trip: Trip | undefined): EditedStop[] {
  if (!trip) return [];
  const byId = new Map<string, EditedStop>();
  for (const day of trip.days) {
    for (const s of day.stops) byId.set(s.id, { id: s.id, name: s.name, dayNumber: day.dayNumber });
  }
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export function toTripEditView(edit: TripEditPayload, message: string, key: string): TripEditView {
  const trip = edit.trip && !edit.awaitsOwner ? mapTrip(edit.trip) : undefined;
  const state = stateOf(edit, edit.summary || message);
  const summary = edit.summary || message || (state === "failed" ? EDIT_FAILED_MESSAGE : "");
  return {
    key,
    tripId: edit.tripId,
    tripTitle: trip?.title || undefined,
    state,
    summary,
    added: stopsOf(edit.addedStopIds, trip),
    changed: stopsOf(edit.changedStopIds, trip),
    unresolved: edit.unresolved.map((u) => ({
      query: u.query,
      cityName: u.cityName,
      dayNumber: u.dayNumber,
    })),
    awaitsOwner: edit.awaitsOwner,
    priorVersion: edit.priorVersion,
    appliedVersion: edit.appliedVersion,
    canUndo: state === "applied" && !edit.awaitsOwner,
    trip,
  };
}

/** `"Query" in City, day 2`; the city and day are left off when the server gave none. */
export function unresolvedLine(u: UnresolvedLine): string {
  let line = `"${u.query}"`;
  if (u.cityName) line += ` in ${u.cityName}`;
  if (u.dayNumber > 0) line += `${u.cityName ? "," : " on"} day ${u.dayNumber}`;
  return line;
}

export function stopLine(s: EditedStop): string {
  return `${s.name} · Day ${s.dayNumber}`;
}
