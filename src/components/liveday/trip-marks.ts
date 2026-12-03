/* The ticks of one trip, as signals. The day screen and Overview both use it,
   so a choice made in either replaces the one kept from the other. */

import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { createMarks, type MarkInput } from "@/lib/liveday/marks";
import type { StopStatus } from "@/lib/liveday/types";
import { logger } from "@/lib/logger";

export interface TripMarksInput {
  tripId: () => string;
  /** Whose ticks: see `MarksDeps`. */
  accountId: () => string | null;
  signedInAs: () => string | null;
  /** The viewer may tick this trip's stops. */
  may: () => boolean;
  online: () => boolean;
  mark: (input: MarkInput) => Promise<unknown>;
  onSaved: (stopId: string, status: StopStatus) => void;
  onRefused: (stopId: string) => void;
  /** Reads the trip from the server again and shows it. */
  reread: () => Promise<unknown>;
}

export function createTripMarks(p: TripMarksInput) {
  const [rev, setRev] = createSignal(0, { ownedWrite: true });
  const tripId = createMemo(() => p.tripId());
  // A memo, so a profile that loads without changing who it is changes nothing.
  const accountId = createMemo(() => p.accountId());

  const marks = createMemo(() => {
    const m = createMarks({
      tripId: tripId(),
      accountId: accountId(),
      signedInAs: p.signedInAs,
      maySend: () => untrack(() => p.online() && p.may()),
      mark: (input) => p.mark(input),
      onChange: () => setRev((n) => n + 1),
      onSaved: (stopId, status) => p.onSaved(stopId, status),
      onRefused: (stopId) => p.onRefused(stopId),
      onSettledElsewhere: () => {
        p.reread().catch((err: unknown) => logger.warn("[liveday] trip not read again", err));
      },
    });
    onCleanup(() => m.close());
    return m;
  });

  // Ticks kept on the device go out when the screen opens and when the connection is back.
  createEffect(
    () => ({ m: marks(), go: p.online() && p.may() }),
    ({ m, go }) => {
      // After this flush, not inside it: the host lands its writes before a call.
      if (go) queueMicrotask(() => void m.flush());
    },
  );

  return {
    /** The status to draw for a stop, given what the server last said. */
    shown: (stopId: string, serverStatus: StopStatus): StopStatus => {
      rev();
      return marks().shown(stopId, serverStatus);
    },
    unconfirmed: (): ReadonlyMap<string, StopStatus> => {
      rev();
      return marks().unconfirmed();
    },
    /** How many ticks are kept on the device waiting to be sent again. */
    kept: (): number => {
      rev();
      return marks().kept();
    },
    set: (dayId: string, stopId: string, status: StopStatus) =>
      untrack(marks).set(dayId, stopId, status),
  };
}
