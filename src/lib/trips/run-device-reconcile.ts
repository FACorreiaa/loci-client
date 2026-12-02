// The one-time push of device-only notes and dates, with everything it needs.
// Loaded on demand by DeviceCopyReconciler, so the reconcile, the offline
// store and the trips API stay out of the app shell's chunk.
import { Code, ConnectError } from "@connectrpc/connect";
import type { QueryClient } from "@tanstack/solid-query";
import { noteTripTrackingUnimplemented } from "~/lib/api/trip-capability-state";
import { fetchTrip, mapTrip, tripTracking } from "~/lib/api/trips";
import { planApi } from "~/lib/api/trip-plan";
import { listOfflineItineraries, markItineraryReconciled } from "~/lib/itinerary-offline-store";
import { reconcileWhenTracking } from "./reconcile-device-copies";

const pad = (n: number) => String(n).padStart(2, "0");

/** The user's local date as yyyy-mm-dd. */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export function runDeviceReconcile(input: {
  qc: QueryClient;
  userId: string;
  isCurrentUser: () => boolean;
}) {
  return reconcileWhenTracking("new", {
    userId: input.userId,
    today: localToday(),
    isCurrentUser: input.isCurrentUser,
    list: listOfflineItineraries,
    mark: markItineraryReconciled,
    fetchTrip,
    setKept: tripTracking.setKept,
    setStopNote: tripTracking.setStopNote,
    setDates: (a) => planApi.setDates(a.tripId, a.start, a.end, a.baseVersion).then(mapTrip),
    onUnimplemented: () =>
      noteTripTrackingUnimplemented(
        input.qc,
        new ConnectError("unimplemented", Code.Unimplemented),
      ),
  });
}
