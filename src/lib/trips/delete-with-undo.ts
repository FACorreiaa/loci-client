// Delete a trip and offer to take it back. The toast lives in the app-level
// Toaster and its Undo closes over the query client and the trip id only, so
// it still works after the caller (the editor) has navigated away.
import type { QueryClient } from "@tanstack/solid-query";
import { evictTrip, tripKeys, tripTracking, type Trip } from "~/lib/api/trips";
import { showToast } from "~/lib/toast-store";

export const UNDO_TTL_MS = 8000;

export interface DeleteTripDeps {
  remove: (tripId: string) => Promise<void>;
  restoreDeleted: (tripId: string) => Promise<unknown>;
}

export async function deleteTripWithUndo(
  qc: QueryClient,
  trip: Trip,
  deps: DeleteTripDeps = tripTracking,
): Promise<void> {
  await deps.remove(trip.id);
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
        } catch {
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
