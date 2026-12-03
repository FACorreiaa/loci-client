/* ============================================================
   Ticking stops off: open, done, skipped.

   A tick shows at once and is sent after. One that cannot be
   delivered (no connection, the server down for a moment) is
   kept on the device and sent later: when the screen opens, when
   the connection is back, and with growing pauses in between.
   One the server refuses is taken back and the traveller is told.

   This holds only what the server has not confirmed yet. Once a
   tick is saved the host is told (`onSaved`) and writes it into
   its own copy of the trip, so nothing flips back while the
   trip is read again.

   On the device each unconfirmed tick has an entry of its own,
   named by account, trip and stop. Nothing is ever written as a
   list, so two tabs cannot overwrite each other's ticks, and
   another account finds none of them. The device is the truth:
   before a tick is sent, and when its answer is in, the entry is
   read again, because another tab, or Overview, may have sent it
   or put a newer choice in its place.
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

/** Storage that can also be listed and watched, as the browser's can. */
export interface TickStore extends KeyValueStore {
  keys: () => string[];
  /** Calls back when another tab changed an entry; with null when it cleared them all. */
  watch: (changed: (key: string | null) => void) => () => void;
}

export interface MarksDeps {
  tripId: string;
  /**
   * Whose ticks these are. Without an account nothing is kept on the device:
   * there would be no telling whose it was.
   */
  accountId: string | null;
  /** Who a call would be made as right now; another tab may have signed someone else in. */
  signedInAs?(): string | null;
  /** MarkStop. Rejects when the tick did not land. */
  mark(input: MarkInput): Promise<unknown>;
  /** True for a failure that says nothing about the tick: keep it and try again. */
  isUndelivered?: (err: unknown) => boolean;
  /** False while there is no point in trying (the device is offline). */
  maySend?(): boolean;
  /** Where unsent ticks are kept; the browser's storage unless told otherwise. */
  store?: TickStore;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** What `shown` answers may have changed. */
  onChange?(): void;
  /** The server took the tick: write it into the trip the screen draws. */
  onSaved?(stopId: string, status: StopStatus): void;
  /** The server refused the tick; it is no longer shown. */
  onRefused?(stopId: string, status: StopStatus, err: unknown): void;
  /**
   * Another tab has had an answer for a tick shown here. `onSaved` was called
   * on the likely guess that it was yes; read the trip again to be sure.
   */
  onSettledElsewhere?(): void;
}

export interface Marks {
  /** The status to draw for a stop, given what the server last said. */
  shown(stopId: string, serverStatus: StopStatus): StopStatus;
  /** Every stop whose shown status the server has not confirmed. */
  unconfirmed(): ReadonlyMap<string, StopStatus>;
  /** The traveller ticked a stop. Shows at once. */
  set(dayId: string, stopId: string, status: StopStatus): void;
  /** How many ticks are kept on the device waiting to be sent again. */
  kept(): number;
  /** Sends the kept ticks; call it when the connection is back and on opening the screen. */
  flush(): Promise<void>;
  /** The screen is going away: no more tries from here. What is on its way still lands. */
  close(): void;
}

/** The pauses between tries grow from the first to the second. */
export const FIRST_RETRY_MS = 5_000;
export const LONGEST_RETRY_MS = 5 * 60_000;

/**
 * True for a failure that is not an answer about the tick: what connect-web
 * throws when the request never reached the server or the server was down,
 * and a session that ended, which the same account can begin again.
 * Judged by the error alone: `navigator.onLine` is absent or wrong in too many places.
 */
export function isUndelivered(err: unknown): boolean {
  if (err instanceof ConnectError) {
    if (
      err.code === Code.Unavailable ||
      err.code === Code.DeadlineExceeded ||
      err.code === Code.Canceled ||
      err.code === Code.Unauthenticated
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
  /** The entry on the device for exactly this choice; missing when it could not be written. */
  raw?: string;
}

const STATUSES: readonly StopStatus[] = ["open", "done", "skipped"];

const tripPrefix = (accountId: string, tripId: string) =>
  `loci.liveday.marks.v2:${accountId}:${tripId}:`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function parseWant(raw: string): Want | undefined {
  try {
    const v: unknown = JSON.parse(raw);
    if (!isRecord(v) || typeof v.dayId !== "string") return undefined;
    const status = STATUSES.find((s) => s === v.status);
    return status && { dayId: v.dayId, status, raw };
  } catch {
    return undefined;
  }
}

/** The browser's storage as the ticks use it, or nothing where there is none. */
function browserStore(): TickStore | undefined {
  const store = deviceStore();
  if (!store || typeof window === "undefined") return undefined;
  return {
    getItem: (key) => store.getItem(key),
    setItem: (key, value) => store.setItem(key, value),
    removeItem: (key) => store.removeItem(key),
    keys: () => Object.keys(store),
    watch: (changed) => {
      const onStorage = (e: StorageEvent) => changed(e.key);
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    },
  };
}

export function createMarks(deps: MarksDeps): Marks {
  const { accountId } = deps;
  const store = accountId ? (deps.store ?? browserStore()) : undefined;
  const prefix = accountId ? tripPrefix(accountId, deps.tripId) : "";
  const undelivered = deps.isUndelivered ?? isUndelivered;
  const setTimer = deps.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer =
    deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));

  /** The latest choice per stop the server has not confirmed. */
  const wants = new Map<string, Want>();
  /**
   * The stops whose tick waits for its next try: those that could not be
   * delivered, those found on the device on opening, and those another tab
   * made (it is sending them; the next try here finds them gone).
   */
  const waiting = new Set<string>();
  /** One send per stop at a time. */
  const flying = new Map<string, Promise<void>>();
  let timer: unknown;
  let pause = FIRST_RETRY_MS;
  let closed = false;
  let made = 0;

  /** The entry on the device: null when there is none, undefined when that cannot be told. */
  const stored = (stopId: string): Want | null | undefined => {
    try {
      const raw = store?.getItem(prefix + stopId);
      if (raw === undefined) return undefined;
      return raw === null ? null : (parseWant(raw) ?? null);
    } catch {
      return undefined;
    }
  };

  /** Every choice goes on the device at once, so closing the page mid-request loses none. */
  const put = (stopId: string, want: Want) => {
    // The id tells one choice from another with the same status.
    const id = `${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}.${++made}`;
    const raw = JSON.stringify({ dayId: want.dayId, status: want.status, id });
    try {
      store?.setItem(prefix + stopId, raw);
      if (store) want.raw = raw;
    } catch {
      // The tick still shows and is still tried; it just will not outlive the
      // page. An older choice must not stay behind and pass for the latest.
      remove(stopId);
    }
  };

  const remove = (stopId: string) => {
    try {
      store?.removeItem(prefix + stopId);
    } catch {
      // Sent again on the next opening, which changes nothing on the server.
    }
  };

  /** Brings what is held here up to date with the device. */
  const reconcile = (stopId: string) => {
    const here = wants.get(stopId);
    const there = stored(stopId);
    if (there === undefined || (there && there.raw === here?.raw)) return;
    if (there) {
      // Made in another tab, or in Overview, since.
      wants.set(stopId, there);
      waiting.add(stopId);
      plan();
      return;
    }
    // Never written, or gone: whoever removed it has had the server's answer.
    if (!here?.raw) return;
    wants.delete(stopId);
    waiting.delete(stopId);
    deps.onSaved?.(stopId, here.status);
    deps.onSettledElsewhere?.();
  };

  /** The server has answered for `sent`, yes or no. A newer choice stays, whoever made it. */
  const answered = (stopId: string, sent: Want) => {
    if (sent.raw !== undefined && stored(stopId)?.raw === sent.raw) remove(stopId);
    if (wants.get(stopId) === sent) {
      wants.delete(stopId);
      waiting.delete(stopId);
    }
    if (stored(stopId)) reconcile(stopId);
  };

  const attempt = async (stopId: string): Promise<void> => {
    reconcile(stopId);
    const sent = wants.get(stopId);
    if (!sent) {
      deps.onChange?.();
      return;
    }
    // Sent as somebody else it would be refused, and lost to the one who made it.
    if (accountId && deps.signedInAs && deps.signedInAs() !== accountId) {
      waiting.add(stopId);
      plan();
      return;
    }
    let failure: { err: unknown } | undefined;
    try {
      await deps.mark({ tripId: deps.tripId, dayId: sent.dayId, stopId, status: sent.status });
    } catch (err) {
      failure = { err };
    }
    if (failure && undelivered(failure.err)) {
      // Kept with whatever the latest choice is, until the next try.
      if (wants.has(stopId)) waiting.add(stopId);
      plan();
      deps.onChange?.();
      return;
    }
    answered(stopId, sent);
    if (!failure) {
      pause = FIRST_RETRY_MS;
      deps.onSaved?.(stopId, sent.status);
    } else if (!wants.has(stopId)) {
      deps.onRefused?.(stopId, sent.status, failure.err);
    }
    deps.onChange?.();
    // The traveller may have ticked again here meanwhile; that one goes next, on its own.
    if (wants.has(stopId) && !waiting.has(stopId)) await attempt(stopId);
  };

  const send = (stopId: string): Promise<void> => {
    const already = flying.get(stopId);
    if (already) return already;
    const run = attempt(stopId).finally(() => flying.delete(stopId));
    flying.set(stopId, run);
    return run;
  };

  const sendWaiting = async () => {
    if (deps.maySend?.() === false) return;
    await Promise.all([...waiting].map(send));
  };

  function plan() {
    if (closed || timer !== undefined || waiting.size === 0) return;
    timer = setTimer(() => {
      timer = undefined;
      pause = Math.min(pause * 2, LONGEST_RETRY_MS);
      void sendWaiting().then(plan);
    }, pause);
  }

  /** Takes in what is on the device for this trip. */
  const load = () => {
    try {
      for (const key of store?.keys() ?? []) {
        if (key.startsWith(prefix)) reconcile(key.slice(prefix.length));
      }
    } catch {
      // Unreadable: nothing was kept as far as anyone can tell.
    }
  };

  load();
  const unwatch = store?.watch((key) => {
    if (key === null) for (const stopId of wants.keys()) reconcile(stopId);
    else if (key.startsWith(prefix)) reconcile(key.slice(prefix.length));
    else return;
    deps.onChange?.();
  });

  return {
    shown: (stopId, serverStatus) => wants.get(stopId)?.status ?? serverStatus,
    unconfirmed: () => new Map([...wants].map(([stopId, want]) => [stopId, want.status])),
    set: (dayId, stopId, status) => {
      const want: Want = { dayId, status };
      wants.set(stopId, want);
      waiting.delete(stopId);
      put(stopId, want);
      deps.onChange?.();
      void send(stopId);
    },
    kept: () => waiting.size,
    flush: async () => {
      if (closed) return;
      clearTimer(timer);
      timer = undefined;
      pause = FIRST_RETRY_MS;
      await sendWaiting();
      plan();
    },
    close: () => {
      closed = true;
      clearTimer(timer);
      timer = undefined;
      unwatch?.();
    },
  };
}
