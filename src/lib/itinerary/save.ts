/* ============================================================
   What Save does, decided apart from the page.

   The device copy always comes first. Past that, a server that
   tracks trips keeps the trip AND still bookmarks it with the
   chat session id, so older iOS builds see web saves (the
   bookmark's twin is hidden by that session id on this side).
   ============================================================ */

import { Code, ConnectError } from "@connectrpc/connect";
import type { Trip } from "@/lib/api/trips";
import type { TripTracking } from "@/lib/api/trip-capability";
import { normalizeName } from "./trip-view";

export type SaveStep = "device" | "keep" | "bookmark";

export interface PlanSaveInput {
  signedIn: boolean;
  tracking: TripTracking;
  /** The trip behind this itinerary, when it is known. */
  trip?: Trip;
  sessionId: string;
}

/** Only an owned trip on a tracking server can be kept; every save bookmarks. */
export function planSave(input: PlanSaveInput): SaveStep[] {
  const steps: SaveStep[] = ["device"];
  if (!input.signedIn || !input.sessionId) return steps;
  if (input.tracking === "new" && input.trip && !input.trip.owner) steps.push("keep");
  steps.push("bookmark");
  return steps;
}

export interface SaveToAccountInput extends PlanSaveInput {
  /** Looks the trip up by session; called once, on a tracking server with no trip yet. */
  lookup: () => Promise<Trip | null | undefined>;
  /** Resolves with the kept trip, or null when there was nothing to keep. */
  keep: () => Promise<unknown>;
  /** `withSession: false` is the retry for a chat session the server no longer has. */
  bookmark: (withSession: boolean) => Promise<unknown>;
  /** An Unimplemented answer from keep: the server is older than the cache said. */
  onUnimplemented: (err: unknown) => void;
  /**
   * True when this Save wrote the first device copy of the itinerary. Once
   * the trip is kept such a copy holds nothing the server lacks, so it is
   * marked reconciled (see `markReconciled`). An older copy may still hold
   * notes and dates from before the server tracked them, and is left for the
   * one-time reconcile.
   */
  copyIsNew?: boolean;
  /** Marks the device copy reconciled for the signed-in account. */
  markReconciled?: () => Promise<void>;
}

/**
 * A device copy that a Save on a tracking server just created, for a trip it
 * just kept, must not be reconciled later: that would keep the trip again
 * after the user moved it to drafts, and push back a note or date they cleared.
 */
async function markNewCopyReconciled(
  copyIsNew: boolean | undefined,
  markReconciled: (() => Promise<void>) | undefined,
) {
  if (!copyIsNew || !markReconciled) return;
  await markReconciled().catch((err: unknown) => {
    console.error("Failed to mark the device copy reconciled:", err);
  });
}

/**
 * The account half of Save (the device copy is already written).
 * Resolves with whether the trip was kept; throws when nothing reached the account.
 */
export async function saveToAccount(input: SaveToAccountInput): Promise<{ kept: boolean }> {
  let trip = input.trip;
  if (input.signedIn && input.tracking === "new" && !trip) {
    trip = (await input.lookup().catch(() => null)) ?? undefined;
  }
  const steps = planSave({ ...input, trip });
  let kept = false;
  // Whether this server is known to track trips. An Unimplemented keep proves
  // it does not, whatever the cached capability said.
  let tracks = input.tracking === "new";
  if (steps.includes("keep")) {
    try {
      kept = (await input.keep()) != null;
      if (kept) await markNewCopyReconciled(input.copyIsNew, input.markReconciled);
    } catch (err) {
      if (!(err instanceof ConnectError && err.code === Code.Unimplemented)) throw err;
      input.onUnimplemented(err);
      tracks = false;
    }
  }
  if (steps.includes("bookmark")) {
    try {
      await bookmarkWithFallback(input.bookmark, !kept && !tracks);
    } catch (err) {
      // A kept trip is saved; only the older-app twin is missing.
      if (!kept) throw err;
      console.error("Failed to bookmark itinerary:", err);
    }
  }
  return { kept };
}

/**
 * The bookmark's session id points at a chat session the server may have
 * deleted, which fails the insert. On an old or unknown server any failure but
 * Unimplemented is retried once without it; the server dedupes that twin by
 * title. A tracking server is never sent the sessionless retry: without a
 * session it keeps the user's newest same-city draft from the last day, which
 * may be a different trip.
 */
async function bookmarkWithFallback(
  bookmark: (withSession: boolean) => Promise<unknown>,
  retryWithoutSession: boolean,
) {
  try {
    await bookmark(true);
  } catch (err) {
    if (!retryWithoutSession) throw err;
    if (err instanceof ConnectError && err.code === Code.Unimplemented) throw err;
    await bookmark(false);
  }
}

/** Multi-city: the device copy records the trip id; a tracking server also keeps it. */
export function planMultiCitySave(input: {
  signedIn: boolean;
  tracking: TripTracking;
  tripId?: string;
  /** Whether the parent trip is the caller's own (a co-planner's is not kept). */
  owned?: boolean;
}): { recordTripId?: string; keep: boolean } {
  return {
    recordTripId: input.tripId || undefined,
    keep: input.signedIn && input.tracking === "new" && !!input.tripId && input.owned === true,
  };
}

/** The bookmark request: the session id goes with it, except on the retry. */
export function bookmarkRequest<T extends object>(
  base: T,
  sessionId: string,
  withSession: boolean,
) {
  return { ...base, session_id: withSession ? sessionId : undefined };
}

export interface MultiCitySaveInput {
  signedIn: boolean;
  tracking: TripTracking;
  tripId?: string;
  /** The parent trip, to see whose it is. */
  loadTrip: (tripId: string) => Promise<Trip>;
  /** Writes the device copy, recording `tripId` on it. Throws when that fails. */
  saveDevice: (tripId: string | undefined) => Promise<void>;
  setKept: (tripId: string) => Promise<unknown>;
  /** True when the error was Unimplemented (and the capability has been flipped). */
  onUnimplemented: (err: unknown) => boolean;
  /** Whether this device already holds a copy; read before `saveDevice` writes one. */
  hasCopy?: () => Promise<boolean>;
  /** Marks the device copy reconciled; called after a keep, for a copy this save created. */
  markReconciled?: () => Promise<void>;
}

/**
 * A multi-city save: the device copy first, then, on a tracking server and the
 * caller's own parent trip, the keep. "synced" when the trip was kept,
 * "device" when only the device copy was written, "failed" when keep failed.
 */
export async function saveMultiCity(
  input: MultiCitySaveInput,
): Promise<"synced" | "device" | "failed"> {
  const owned =
    input.signedIn && input.tracking === "new" && input.tripId
      ? await input
          .loadTrip(input.tripId)
          .then((t) => !t.owner)
          .catch(() => false)
      : false;
  const plan = planMultiCitySave({
    signedIn: input.signedIn,
    tracking: input.tracking,
    tripId: input.tripId,
    owned,
  });
  // Unreadable counts as an existing copy: leaving it to the reconcile is safe.
  const copyIsNew = plan.keep && input.hasCopy ? !(await input.hasCopy().catch(() => true)) : false;
  await input.saveDevice(plan.recordTripId);
  if (!plan.keep || !plan.recordTripId) return "device";
  try {
    await input.setKept(plan.recordTripId);
    await markNewCopyReconciled(copyIsNew, input.markReconciled);
    return "synced";
  } catch (err) {
    if (input.onUnimplemented(err)) return "device";
    console.error("Failed to keep the trip:", err);
    return "failed";
  }
}

/** Saved on this device, or kept in the account (a kept trip needs no device copy). */
export const isSavedState = (input: { savedOffline: boolean; trip?: Trip }): boolean =>
  input.savedOffline || !!input.trip?.savedAt;

/** What a saved Save says: "on this device" only when there is a device copy. */
export const savedLabel = (input: { savedOffline: boolean }): string =>
  input.savedOffline ? "Saved on this device" : "Saved to your trips";

/**
 * The stop a note belongs to, matched by name. A name that matches no stop or
 * several (the same place on two days) has no single answer: the note stays
 * on the device.
 */
export function stopForNote(trip: Trip, stopName: string) {
  const want = normalizeName(stopName);
  if (!want) return undefined;
  const found = trip.days.flatMap((d) => d.stops).filter((s) => normalizeName(s.name) === want);
  return found.length === 1 ? found[0] : undefined;
}

/** Notes the server holds, by stop name; names that are ambiguous are left out. */
export function serverStopNotes(trip: Trip | undefined): Record<string, string> {
  const notes: Record<string, string> = {};
  if (!trip) return notes;
  for (const stop of trip.days.flatMap((d) => d.stops)) {
    if (stop.userNote && stopForNote(trip, stop.name)) notes[stop.name] = stop.userNote;
  }
  return notes;
}

/** End date of a trip of `dayCount` days starting on `start` (yyyy-mm-dd). */
export function endDateFor(start: string, dayCount: number): string {
  const [y, m, d] = start.split("-").map(Number);
  const end = new Date(Date.UTC(y, m - 1, d + Math.max(dayCount, 1) - 1));
  return end.toISOString().slice(0, 10);
}
