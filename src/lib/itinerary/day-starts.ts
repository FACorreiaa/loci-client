/* How each day of a trip begins from the stay in its city, for the itinerary
   page. Loaded imperatively into a signal, like the trip itself there
   (createTripView): reading a solid-query `.data` on that route suspends to
   the app-wide loading boundary and blanks the page. */

import { createEffect, createMemo, createSignal } from "solid-js";
import type { DayStart } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { fetchStayTransport } from "@/lib/api/trip-plan";
import type { Trip } from "@/lib/api/trips";

type Fetch = typeof fetchStayTransport;

/** The part of a trip that decides its day starts. */
const keyOf = (t: Trip | undefined) =>
  t ? `${t.id}:${t.version}:${t.stays.map((s) => s.cityName).join("|")}` : "";

/**
 * Day id to its "from your hotel" line. Refetched whenever the trip's version
 * moves, since a new stay or a new first stop changes the answer. A stay
 * whose transport cannot be read simply has no lines.
 */
export function createDayStarts(trip: () => Trip | undefined, fetch: Fetch = fetchStayTransport) {
  const [starts, setStarts] = createSignal<Record<string, DayStart>>({});
  // A load that finishes after a newer one started must not win.
  let seq = 0;

  // The trip, held until the part of it that decides the answer moves: the
  // memo's `equals` is what stops a refetch for a trip that only changed
  // elsewhere, since an effect runs whenever its compute does.
  const source = createMemo(() => trip(), { equals: (a, b) => keyOf(a) === keyOf(b) });

  createEffect(
    () => source(),
    (t) => {
      const mine = ++seq;
      if (!t || t.stays.length === 0) {
        setStarts({});
        return;
      }
      void (async () => {
        const loaded = await Promise.all(
          t.stays.map((stay) => fetch(t.id, stay.cityName).catch(() => null)),
        );
        if (mine !== seq) return;
        const next: Record<string, DayStart> = {};
        for (const transport of loaded) {
          for (const start of transport?.dayStarts ?? []) next[start.dayId] = start;
        }
        setStarts(next);
      })();
    },
  );

  return starts;
}
