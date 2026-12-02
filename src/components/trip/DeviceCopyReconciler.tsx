// Mounts once. When signed in on a server that tracks trips, pushes the notes
// and start dates this browser holds alone up to the account, once per user.
import { createEffect, createMemo, onCleanup } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import { useAuth } from "~/contexts/AuthContext";
import { useTripTracking } from "~/lib/api/trip-capability";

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

      // The work itself is loaded only now, on a tracking server with someone
      // signed in: nobody else downloads the reconcile or the trips API.
      const run = () =>
        void import("~/lib/trips/run-device-reconcile")
          .then(({ runDeviceReconcile }) =>
            runDeviceReconcile({
              qc,
              userId,
              isCurrentUser: () => auth.user()?.id === userId,
            }),
          )
          .catch((err: unknown) => console.error("Device copy reconcile failed:", err));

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
