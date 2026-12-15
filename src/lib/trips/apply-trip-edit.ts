// Apply an AI trip edit to the client's cache and undo it again. Cards and every
// chat surface call this; the toast's Undo closes over the query client and the
// view only, so it still works after the page that raised it is gone.
import type { QueryClient } from "@tanstack/solid-query";
import { createStore } from "solid-js";
import { isTripConflict, rememberTrip, tripKeys, tripTracking, type Trip } from "~/lib/api/trips";
import { FIX_STALE_UNDO } from "~/lib/fixday/stale-copy";
import { logger } from "~/lib/logger";
import { dismissToast, showToast } from "~/lib/toast-store";
import { toastForMark } from "./mark-toast";
import { clearEditHighlights, setEditHighlights } from "./edit-highlights";
import type { TripEditView } from "./trip-edit";

export type UndoStatus = "idle" | "undoing" | "undone" | "stale" | "failed";

export interface UndoDeps {
  restoreVersion: (i: { tripId: string; version: bigint; baseVersion: bigint }) => Promise<Trip>;
}

/** The trip as written to the cache, on apply and on undo. */
export interface ApplyHooks {
  onTrip?: (trip: Trip) => void;
}

export const TRIP_EDIT_UNDO_TTL_MS = 8000;
const STALE_MESSAGE = "This trip has changed since. Use History on the trip to go back.";

// The Map is the source of truth for "applied once" and for Undo's guard: a store
// read in the same frame as its write returns the old value. The store mirrors
// each status for `undoStatus` alone.
const entries = new Map<string, { status: UndoStatus; hooks?: ApplyHooks }>();
const [statuses, setStatuses] = createStore<Record<string, UndoStatus | undefined>>({});

const setStatus = (key: string, status: UndoStatus) => {
  const entry = entries.get(key);
  if (entry) entry.status = status;
  setStatuses((s) => {
    s[key] = status;
  });
};

const toastId = (view: TripEditView) => `trip-edit-${view.key}`;

// The page that gave the hook may be gone by now; it must never break an apply or an Undo.
function callHook(hooks: ApplyHooks | undefined, trip: Trip): void {
  try {
    hooks?.onTrip?.(trip);
  } catch (err) {
    logger.warn("trip edit onTrip hook failed", { err });
  }
}

// `rememberTrip` overwrites unconditionally, so a replay after Undo would put the
// older edited trip back over the restored one.
function writeTrip(qc: QueryClient, trip: Trip): Trip {
  const cached = qc.getQueryData<Trip>(tripKeys.detail(trip.id));
  if (cached && trip.version < cached.version) return cached;
  rememberTrip(qc, trip);
  return trip;
}

export function applyTripEdit(qc: QueryClient, view: TripEditView, hooks?: ApplyHooks): void {
  if (view.state !== "applied") return;
  if (entries.has(view.key)) {
    // A replay ("Try again", a reconnect): refresh the cache and nothing else.
    if (view.trip) writeTrip(qc, view.trip);
    return;
  }
  entries.set(view.key, { status: "idle", hooks });
  let kept: Trip | undefined;
  if (view.trip) {
    kept = writeTrip(qc, view.trip);
  } else {
    void qc.invalidateQueries({ queryKey: tripKeys.detail(view.tripId) });
    void qc.invalidateQueries({ queryKey: tripKeys.list() });
  }
  void qc.invalidateQueries({ queryKey: tripKeys.versions(view.tripId) });
  setEditHighlights(view.tripId, {
    added: view.added.map((s) => s.id),
    changed: view.changed.map((s) => s.id),
    version: view.appliedVersion,
  });
  if (kept) callHook(hooks, kept);
  if (view.canUndo) {
    showToast({
      id: toastId(view),
      title: "Trip updated",
      ttlMs: TRIP_EDIT_UNDO_TTL_MS,
      action: { label: "Undo", run: () => undoTripEdit(qc, view) },
    });
  }
  if (view.finish) {
    const { points, dayFinished, tripFinished, dayId, dayNumber } = view.finish;
    toastForMark({ points, dayFinished, tripFinished }, { tripId: view.tripId, dayId, dayNumber });
  }
}

export async function undoTripEdit(
  qc: QueryClient,
  view: TripEditView,
  deps: UndoDeps = tripTracking,
): Promise<void> {
  let entry = entries.get(view.key);
  if (!entry) {
    entry = { status: "idle" };
    entries.set(view.key, entry);
  }
  if (entry.status === "undoing" || entry.status === "undone") return;
  setStatus(view.key, "undoing");
  try {
    const restored = await deps.restoreVersion({
      tripId: view.tripId,
      version: view.priorVersion,
      baseVersion: view.appliedVersion,
    });
    rememberTrip(qc, restored);
    void qc.invalidateQueries({ queryKey: tripKeys.versions(view.tripId) });
    clearEditHighlights(view.tripId);
    setStatus(view.key, "undone");
    showToast({ id: toastId(view), title: "Change undone", ttlMs: TRIP_EDIT_UNDO_TTL_MS });
    callHook(entry.hooks, restored);
  } catch (err) {
    if (isTripConflict(err)) {
      setStatus(view.key, "stale");
      void qc.invalidateQueries({ queryKey: tripKeys.detail(view.tripId) });
      void qc.invalidateQueries({ queryKey: tripKeys.versions(view.tripId) });
      showToast({
        id: toastId(view),
        title: view.fix ? FIX_STALE_UNDO : STALE_MESSAGE,
        ttlMs: TRIP_EDIT_UNDO_TTL_MS,
      });
    } else {
      setStatus(view.key, "failed");
      dismissToast(toastId(view));
    }
  }
}

/** Reactive, keyed by `view.key`. */
export function undoStatus(view: TripEditView): UndoStatus {
  return statuses[view.key] ?? "idle";
}
