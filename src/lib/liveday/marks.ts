/* ============================================================
   Ticking stops off: open, done, skipped.

   A tick shows at once and is sent after. One that cannot be
   sent because the device is offline is kept on the device and
   sent later, the last state per stop winning. One the server
   refuses is taken back and the traveller is told.

   This holds only what the server has not confirmed yet. Once a
   tick is saved the host is told (`onSaved`) and writes it into
   its own copy of the trip, so nothing flips back while the
   trip is read again.
   ============================================================ */

import { Code, ConnectError } from "@connectrpc/connect";
import { deviceStore, type KeyValueStore } from "./origin";
import type { StopStatus } from "./types";

export interface MarkInput {
  tripId: string;
  dayId: string;
  stopId: string;
  status: StopStatus;
}

export interface MarksDeps {
  tripId: string;
  /** MarkStop. Rejects when the tick did not land. */
  mark(input: MarkInput): Promise<unknown>;
  /** True when a failure means "could not reach the server", not "the server said no". */
  isOffline?(err: unknown): boolean;
  /** Where unsent ticks are kept; the browser's storage unless told otherwise. */
  store?: KeyValueStore;
  /** What `shown` answers may have changed. */
  onChange?(): void;
  /** The server took the tick: write it into the trip the screen draws. */
  onSaved?(stopId: string, status: StopStatus): void;
  /** The server refused the tick; it is no longer shown. */
  onRefused?(stopId: string, status: StopStatus, err: unknown): void;
}

export interface Marks {
  /** The status to draw for a stop, given what the server last said. */
  shown(stopId: string, serverStatus: StopStatus): StopStatus;
  /** The traveller ticked a stop. Shows at once. */
  set(dayId: string, stopId: string, status: StopStatus): void;
  /** How many ticks are kept on the device waiting for a connection. */
  kept(): number;
  /** Sends the kept ticks; call it when the connection is back and on opening the screen. */
  flush(): Promise<void>;
}

/**
 * True for what connect-web throws when the request never reached the server.
 * Judged by the error alone: `navigator.onLine` is absent or wrong in too many places.
 */
export function isOfflineError(err: unknown): boolean {
  if (err instanceof ConnectError) {
    if (
      err.code === Code.Unavailable ||
      err.code === Code.DeadlineExceeded ||
      err.code === Code.Canceled
    ) {
      return true;
    }
    // A fetch that failed outright surfaces as Unknown with the TypeError as its cause;
    // an Unknown the server sent has no such cause and is a refusal.
    return err.code === Code.Unknown && err.cause instanceof TypeError;
  }
  return err instanceof TypeError;
}

interface Want {
  dayId: string;
  status: StopStatus;
}

const STATUSES: readonly StopStatus[] = ["open", "done", "skipped"];

const outboxKey = (tripId: string) => `loci.liveday.marks.v1:${tripId}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function readOutbox(store: KeyValueStore | undefined, tripId: string): Map<string, Want> {
  const kept = new Map<string, Want>();
  try {
    const raw = store?.getItem(outboxKey(tripId));
    const parsed: unknown = raw === null || raw === undefined ? undefined : JSON.parse(raw);
    if (!isRecord(parsed)) return kept;
    for (const [stopId, v] of Object.entries(parsed)) {
      if (!isRecord(v) || typeof v.dayId !== "string") continue;
      const status = STATUSES.find((s) => s === v.status);
      if (status) kept.set(stopId, { dayId: v.dayId, status });
    }
  } catch {
    // Unreadable: nothing was kept as far as anyone can tell.
  }
  return kept;
}

export function createMarks(deps: MarksDeps): Marks {
  const store = deps.store ?? deviceStore();
  const offline = (err: unknown) => (deps.isOffline ? deps.isOffline(err) : isOfflineError(err));
  /** The latest tick per stop the server has not confirmed; what was stored comes back here. */
  const wants = readOutbox(store, deps.tripId);
  /**
   * The stops whose tick waits for a connection or for `flush`: those that
   * failed offline, and those found stored from a page that closed mid-request.
   */
  const outbox = new Set(wants.keys());
  /** One send per stop at a time. */
  const flying = new Map<string, Promise<void>>();

  /** Every unconfirmed tick is on the device, so closing the page mid-request loses none. */
  const persist = () => {
    try {
      if (wants.size === 0) store?.removeItem(outboxKey(deps.tripId));
      else store?.setItem(outboxKey(deps.tripId), JSON.stringify(Object.fromEntries(wants)));
    } catch {
      // The tick still shows and is still tried; it just will not outlive the page.
    }
  };

  /** The server has answered for this tick, yes or no. */
  const forget = (stopId: string) => {
    wants.delete(stopId);
    outbox.delete(stopId);
    persist();
  };

  const attempt = async (stopId: string): Promise<void> => {
    const sent = wants.get(stopId);
    if (!sent) return;
    let failure: { err: unknown } | undefined;
    try {
      await deps.mark({ tripId: deps.tripId, dayId: sent.dayId, stopId, status: sent.status });
    } catch (err) {
      failure = { err };
    }
    // The traveller may have ticked again meanwhile; that one goes next, on its own.
    let again = wants.get(stopId) !== sent;
    if (!failure) {
      if (!again) forget(stopId);
      deps.onSaved?.(stopId, sent.status);
    } else if (offline(failure.err)) {
      // Kept with whatever the latest tick is, until `flush`.
      again = false;
      outbox.add(stopId);
    } else if (!again) {
      forget(stopId);
      deps.onRefused?.(stopId, sent.status, failure.err);
    }
    deps.onChange?.();
    if (again) await attempt(stopId);
  };

  const send = (stopId: string): Promise<void> => {
    const already = flying.get(stopId);
    if (already) return already;
    const run = attempt(stopId).finally(() => flying.delete(stopId));
    flying.set(stopId, run);
    return run;
  };

  return {
    shown: (stopId, serverStatus) => wants.get(stopId)?.status ?? serverStatus,
    set: (dayId, stopId, status) => {
      wants.set(stopId, { dayId, status });
      persist();
      deps.onChange?.();
      void send(stopId);
    },
    kept: () => outbox.size,
    flush: async () => {
      await Promise.all([...outbox].map(send));
    },
  };
}
