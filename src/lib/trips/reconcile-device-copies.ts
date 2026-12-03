/* ============================================================
   One-time reconcile of device copies.

   Notes and start dates written before the server tracked them
   exist only in this browser. Once per account, push each into
   an empty server value (the server wins wherever it has one),
   keep the trip if it is still a draft, and mark the record.
   Device data is never deleted.
   ============================================================ */

import { Code, ConnectError } from "@connectrpc/connect";
import type { Trip } from "@/lib/api/trips";
import type { TripTracking } from "@/lib/api/trip-capability";
import type { OfflineItinerary } from "@/lib/itinerary-offline-store";
import { endDateFor, stopForNote } from "@/lib/itinerary/save";

const NOTE_MAX = 2000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ReconcileDeps {
  userId: string;
  list(): Promise<OfflineItinerary[]>;
  mark(id: string, userId: string): Promise<void>;
  fetchTrip(id: string): Promise<Trip>;
  setKept(id: string, kept: boolean): Promise<Trip>;
  setStopNote(a: {
    tripId: string;
    stopId: string;
    note: string;
    baseVersion: bigint;
  }): Promise<Trip>;
  setDates(a: { tripId: string; start: string; end: string; baseVersion: bigint }): Promise<Trip>;
  /** The server answered Unimplemented: it is older than the cache said. */
  onUnimplemented(): void;
  /** False once the signed-in account is no longer `userId`; the run stops. */
  isCurrentUser(): boolean;
  /** The user's local date, yyyy-mm-dd. */
  today: string;
}

export interface ReconcileResult {
  pushed: number;
  skipped: number;
  aborted: boolean;
}

/** Failures that say nothing about this one record: the whole run stops. */
const stopsRun = (err: unknown) =>
  !(err instanceof ConnectError) ||
  [Code.Unimplemented, Code.Unavailable, Code.DeadlineExceeded, Code.Unknown].includes(err.code);

const hasCode = (err: unknown, code: Code) => err instanceof ConnectError && err.code === code;

/** Pushes what the server lacks, chaining versions; returns how many values it sent. */
async function pushRecord(deps: ReconcileDeps, rec: OfflineItinerary, first: Trip) {
  let trip = first;
  let pushed = 0;
  if (!trip.savedAt) trip = await deps.setKept(trip.id, true);

  for (const [name, raw] of Object.entries(rec.stopNotes ?? {})) {
    const note = raw.slice(0, NOTE_MAX);
    if (!note.trim()) continue;
    const stop = stopForNote(trip, name);
    if (!stop || stop.userNote) continue;
    trip = await deps.setStopNote({
      tripId: trip.id,
      stopId: stop.id,
      note,
      baseVersion: trip.version,
    });
    pushed++;
  }

  const start = rec.tripStartDate;
  if (!trip.startDate && start && ISO_DATE.test(start) && start >= deps.today) {
    trip = await deps.setDates({
      tripId: trip.id,
      start,
      end: endDateFor(start, trip.days.length),
      baseVersion: trip.version,
    });
    pushed++;
  }
  return pushed;
}

export async function reconcileDeviceCopies(deps: ReconcileDeps): Promise<ReconcileResult> {
  const result: ReconcileResult = { pushed: 0, skipped: 0, aborted: false };
  if (!deps.isCurrentUser()) return { ...result, aborted: true };
  const records = (await deps.list()).filter((r) => r.tripId && !r.reconciledBy?.[deps.userId]);

  for (const rec of records) {
    if (!deps.isCurrentUser()) {
      result.aborted = true;
      break;
    }
    const tripId = rec.tripId as string;
    try {
      let pushed = 0;
      for (let attempt = 0; ; attempt++) {
        let trip: Trip;
        try {
          trip = await deps.fetchTrip(tripId);
        } catch (err) {
          if (!hasCode(err, Code.NotFound)) throw err;
          await deps.mark(rec.id, deps.userId);
          result.skipped++;
          pushed = -1;
          break;
        }
        if (trip.owner) {
          await deps.mark(rec.id, deps.userId);
          result.skipped++;
          pushed = -1;
          break;
        }
        try {
          pushed = await pushRecord(deps, rec, trip);
          await deps.mark(rec.id, deps.userId);
          break;
        } catch (err) {
          if (!hasCode(err, Code.FailedPrecondition)) throw err;
          if (attempt === 1) {
            pushed = -1;
            result.skipped++;
            break;
          }
        }
      }
      if (pushed > 0) result.pushed += pushed;
    } catch (err) {
      if (!stopsRun(err)) {
        // This record fails for its own reasons; leave it unmarked and go on.
        result.skipped++;
        continue;
      }
      if (hasCode(err, Code.Unimplemented)) deps.onUnimplemented();
      result.aborted = true;
      break;
    }
  }
  return result;
}

/** Runs the reconcile only on a server that tracks trips; null otherwise. */
export async function reconcileWhenTracking(
  tracking: TripTracking,
  deps: ReconcileDeps,
): Promise<ReconcileResult | null> {
  return tracking === "new" ? reconcileDeviceCopies(deps) : null;
}
