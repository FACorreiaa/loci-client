// The Today band's Fix my day chips, as their own download: the desk (`/`)
// loads this only for an owner whose switch is on, so the chips, their
// controller and the ticks they flush stay out of the desk's first load.
import { Show } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import { useAuth } from "~/contexts/AuthContext";
import FixChips, { useFixDay } from "~/components/fixday/FixChips";
import { createOnline } from "~/components/liveday/online";
import { createTripMarks, sharedMarksOptions } from "~/components/liveday/trip-marks";
import { useFixMyDay } from "~/lib/api/entitlements";
import { useMarkStop } from "~/lib/api/gamification";
import { tripKeys } from "~/lib/api/trips";
import { getAuthToken } from "~/lib/auth/tokens";
import type { TripToday } from "~/lib/dashboard/today";
import { fixChipsFor } from "~/lib/fixday/eligible";
import { holdsSession } from "~/lib/trips/live-day-host";
import { currentOfflineUserId } from "~/lib/trip-offline-cache";

/**
 * The chips, with the ticks they flush and drop. Owner only: the band is a
 * glance, and a co-planner suggests from the trip page. Mounted only when the
 * day gets chips, so a viewer, a travel day or another day builds no ticks and
 * sends none. Kept ticks go out only while the switch is on.
 *
 * Each host (this, the live day, the Overview) owns its own controller. The
 * inline result row and its Undo are lost on a switch of view; the toast still
 * offers Undo, and a second run of the same fix is answered by the server's
 * Aborted.
 */
function FixBlock(props: { today: TripToday }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const markStop = useMarkStop();
  const switchOn = useFixMyDay();
  const online = createOnline();
  const invalidateList = () => qc.invalidateQueries({ queryKey: tripKeys.list() });
  const isOwner = () => fixChipsFor(props.today.trip, props.today.day.id, new Date()) === "owner";

  const marks = createTripMarks({
    ...sharedMarksOptions,
    tripId: () => props.today.trip.id,
    accountId: () => (holdsSession(!!user(), getAuthToken()) ? currentOfflineUserId() : null),
    may: () => switchOn() && isOwner(),
    online,
    mark: (input) =>
      markStop.mutate({
        tripId: input.tripId,
        dayId: input.dayId,
        stopId: input.stopId,
        mark: input.status,
        markedAt: input.markedAt,
      }),
    onSaved: () => void invalidateList(),
    reread: invalidateList,
  });
  const fix = useFixDay({
    trip: () => props.today.trip,
    dayId: () => props.today.day.id,
    role: () => (isOwner() ? "owner" : undefined),
    online,
    flush: marks.flush,
    dropTicks: marks.drop,
  });

  return <FixChips fix={fix} role="owner" online={online()} />;
}

/** The band's chips, for the trip's owner on today's day only. */
export default function TodayFix(props: { today: TripToday }) {
  const isOwnerToday = () =>
    fixChipsFor(props.today.trip, props.today.day.id, new Date()) === "owner";
  return (
    <Show when={isOwnerToday()}>
      <FixBlock today={props.today} />
    </Show>
  );
}
