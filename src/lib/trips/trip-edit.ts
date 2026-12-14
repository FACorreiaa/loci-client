// What the "edited trip" card shows, worked out from the server's TripEditPayload.
// Pure: no store, no network. A payload and a TripEditView carry bigints, so
// neither may go onto a StreamingSession or into storage.
import {
  FixChangeKind,
  type DayFinish,
  type FixChange,
  type FixDayResponse,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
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

export type FixChangeKindName = "retimed" | "moved_day" | "replaced" | "skipped" | "reordered";

/** One change a fix made, with the server's own reason for it. */
export interface FixLine {
  stopId: string;
  kind: FixChangeKindName;
  why: string;
  hoursUnverified: boolean;
  newStopId?: string;
}

export interface FixFinish {
  points: number;
  dayFinished: boolean;
  tripFinished: boolean;
  dayId: string;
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
  /** The edit came from "Fix my day": its changes carry the server's reasons. */
  fix: boolean;
  changes: FixLine[];
  finish?: FixFinish;
}

export const EDIT_FAILED_MESSAGE = "I couldn't work that change out. Nothing was changed.";

function stateOf(edit: TripEditPayload): TripEditState {
  if (edit.priorVersion !== edit.appliedVersion) return "applied";
  if (edit.unresolved.length > 0) return "not_found";
  return edit.summary ? "unchanged" : "failed";
}

function stopsOf(ids: string[], trip: Trip | undefined): EditedStop[] {
  if (!trip) return [];
  const byId = new Map<string, EditedStop>();
  for (const day of trip.days) {
    for (const s of day.stops) byId.set(s.id, { id: s.id, name: s.name, dayNumber: day.dayNumber });
  }
  return ids.flatMap((id) => byId.get(id) ?? []);
}

const KIND_NAMES: Partial<Record<FixChangeKind, FixChangeKindName>> = {
  [FixChangeKind.RETIMED]: "retimed",
  [FixChangeKind.MOVED_DAY]: "moved_day",
  [FixChangeKind.REPLACED]: "replaced",
  [FixChangeKind.SKIPPED]: "skipped",
  [FixChangeKind.REORDERED]: "reordered",
};

function fixLinesOf(changes: FixChange[]): FixLine[] {
  return changes.flatMap((c) => {
    const kind = KIND_NAMES[c.kind];
    if (!kind) return [];
    const line: FixLine = {
      stopId: c.stopId,
      kind,
      why: c.why,
      hoursUnverified: c.hoursUnverified,
    };
    if (c.newStopId) line.newStopId = c.newStopId;
    return [line];
  });
}

function finishAt(f: DayFinish, day: { dayId: string; dayNumber: number }): FixFinish {
  return {
    points: f.pointsAwarded,
    dayFinished: f.dayFinished,
    tripFinished: f.tripFinished,
    ...day,
  };
}

export function toTripEditView(edit: TripEditPayload, message: string, key: string): TripEditView {
  const trip = edit.trip && !edit.awaitsOwner ? mapTrip(edit.trip) : undefined;
  const state = stateOf(edit);
  const summary = edit.summary || message || (state === "failed" ? EDIT_FAILED_MESSAGE : "");
  const changes = fixLinesOf(edit.changes);
  let finish: FixFinish | undefined;
  if (edit.finish && trip) {
    // A moved or replaced stop has left the day it was fixed on.
    const first = edit.changes.find(
      (c) => c.kind !== FixChangeKind.MOVED_DAY && c.kind !== FixChangeKind.REPLACED,
    );
    const day = first && trip.days.find((d) => d.stops.some((s) => s.id === first.stopId));
    if (day) finish = finishAt(edit.finish, { dayId: day.id, dayNumber: day.dayNumber });
  }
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
    fix: edit.changes.length > 0 || edit.finish !== undefined,
    changes,
    finish,
  };
}

/** A FixDay answer as the same card and cache path a chat edit takes. */
export function fixDayView(
  res: FixDayResponse,
  at: { tripId: string; dayId: string; key: string },
): TripEditView {
  const trip = res.trip ? mapTrip(res.trip) : undefined;
  const state: TripEditState = res.priorVersion !== res.appliedVersion ? "applied" : "unchanged";
  const changes = fixLinesOf(res.changes);
  const dayNumber = trip?.days.find((d) => d.id === at.dayId)?.dayNumber;
  const finish =
    res.finish && (dayNumber !== undefined || res.finish.tripFinished)
      ? // 0 is reachable only for tripFinished (the day is gone), whose toast ignores it.
        finishAt(res.finish, { dayId: at.dayId, dayNumber: dayNumber ?? 0 })
      : undefined;
  return {
    key: at.key,
    tripId: at.tripId,
    tripTitle: trip?.title || undefined,
    state,
    summary: res.summary,
    added: stopsOf(
      changes.flatMap((c) => c.newStopId ?? []),
      trip,
    ),
    changed: stopsOf(
      changes.map((c) => c.stopId),
      trip,
    ),
    unresolved: [],
    awaitsOwner: false,
    priorVersion: res.priorVersion,
    appliedVersion: res.appliedVersion,
    canUndo: state === "applied",
    trip,
    fix: true,
    changes,
    finish,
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
