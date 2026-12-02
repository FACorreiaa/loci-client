// Mounts once. When signed in on a server that tracks trips, pushes the notes
// and start dates this browser holds alone up to the account, once per user.
import { createEffect, createMemo, onCleanup } from "solid-js";
import { Code, ConnectError } from "@connectrpc/connect";
import { useQueryClient } from "@tanstack/solid-query";
import { useAuth } from "~/contexts/AuthContext";
import { useTripTracking, noteTripTrackingUnimplemented } from "~/lib/api/trip-capability";
import { fetchTrip, mapTrip, tripTracking } from "~/lib/api/trips";
import { planApi } from "~/lib/api/trip-plan";
import { listOfflineItineraries, markItineraryReconciled } from "~/lib/itinerary-offline-store";
import { reconcileWhenTracking } from "~/lib/trips/reconcile-device-copies";

const pad = (n: number) => String(n).padStart(2, "0");

/** The user's local date as yyyy-mm-dd. */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Once per page load per account, however often the effect re-runs.
const started = new Set<string>();

export default function DeviceCopyReconciler() {
  const auth = useAuth();
  const qc = useQueryClient();
  const tracking = useTripTracking();

  let cancel: (() => void) | undefined;
  onCleanup(() => cancel?.());

  // Who to reconcile for: the signed-in user, once the server is known to
  // track trips. The memo keeps an unchanged answer from re-running the effect.
  const target = createMemo(() => {
    const userId = auth.user()?.id;
    return userId && tracking() === "new" ? userId : undefined;
  });

  createEffect(
    () => target(),
    (userId) => {
      if (!userId || started.has(userId)) return;
      started.add(userId);
      // A different account is now signed in: the earlier one's pending run goes.
      cancel?.();

      const run = () =>
        void reconcileWhenTracking("new", {
          userId,
          today: localToday(),
          isCurrentUser: () => auth.user()?.id === userId,
          list: listOfflineItineraries,
          mark: markItineraryReconciled,
          fetchTrip,
          setKept: tripTracking.setKept,
          setStopNote: tripTracking.setStopNote,
          setDates: (a) => planApi.setDates(a.tripId, a.start, a.end, a.baseVersion).then(mapTrip),
          onUnimplemented: () =>
            noteTripTrackingUnimplemented(
              qc,
              new ConnectError("unimplemented", Code.Unimplemented),
            ),
        }).catch((err) => console.error("Device copy reconcile failed:", err));

      if (typeof requestIdleCallback === "function") {
        const handle = requestIdleCallback(run, { timeout: 2000 });
        cancel = () => cancelIdleCallback(handle);
      } else {
        const handle = setTimeout(run, 2000);
        cancel = () => clearTimeout(handle);
      }
    },
  );

  return null;
}
