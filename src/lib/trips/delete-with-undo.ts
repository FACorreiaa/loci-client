// Delete a trip and offer to take it back. The toast lives in the app-level
// Toaster and its Undo closes over the query client and the trip id only, so
// it still works after the caller (the editor) has navigated away.
import type { QueryClient } from "@tanstack/solid-query";
import { evictTrip, tripKeys, tripTracking, type Trip } from "~/lib/api/trips";
import { noteTripTrackingUnimplemented } from "~/lib/api/trip-capability-state";
import { showToast } from "~/lib/toast-store";

export const UNDO_TTL_MS = 8000;

export interface DeleteTripDeps {
  remove: (tripId: string) => Promise<void>;
  restoreDeleted: (tripId: string) => Promise<unknown>;
}

const deleting = new Set<string>();

export async function deleteTripWithUndo(
  qc: QueryClient,
  trip: Trip,
  deps: DeleteTripDeps = tripTracking,
): Promise<void> {
  // A second click while the first delete is in flight would hit the server twice.
  if (deleting.has(trip.id)) return;
  deleting.add(trip.id);
  try {
    await deps.remove(trip.id);
  } catch (err) {
    // An Unimplemented answer means the server lost trip tracking: say so now.
    noteTripTrackingUnimplemented(qc, err);
    showToast({ id: `trip-delete-failed-${trip.id}`, title: "Could not delete the trip" });
    throw err;
  } finally {
    deleting.delete(trip.id);
  }
  // `useDeleteTrip` leaves the cached trip alone so an open editor does not
  // refetch a deleted trip; this is where it goes.
  await evictTrip(qc, trip.id, trip.userId);
  showToast({
    id: `trip-deleted-${trip.id}`,
    title: "Trip deleted",
    ttlMs: UNDO_TTL_MS,
    action: {
      label: "Undo",
      run: async () => {
        try {
          await deps.restoreDeleted(trip.id);
        } catch (err) {
          noteTripTrackingUnimplemented(qc, err);
          showToast({ id: `trip-restore-failed-${trip.id}`, title: "Could not restore the trip" });
          return;
        }
        await Promise.all([
          qc.invalidateQueries({ queryKey: tripKeys.list() }),
          qc.invalidateQueries({ queryKey: tripKeys.detail(trip.id) }),
        ]);
      },
    },
  });
}
