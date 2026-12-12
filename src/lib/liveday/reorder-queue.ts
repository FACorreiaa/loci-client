/* ============================================================
   Saving a changed day: a new order, a move to another day, an
   added stop, a removed stop, a stop locked in place.

   A change shows on the screen at once and the save follows: one
   call about 600 ms after the last change, never two at a time,
   each carrying the version of the latest trip the server sent.

   What the screen shows is always "the server's order with the
   unsaved drops on top", worked out afresh whenever either
   changes. So an answer that arrives while a newer drop waits
   cannot make the list jump back, and a failed save reverts by
   simply no longer being on top.

   No framework here: the calls, the timer and the listeners are
   handed in.
   ============================================================ */

/** As much of a trip as the queue reads. */
export interface QueueTrip {
  id: string;
  version: bigint;
  days: readonly {
    id: string;
    stops: readonly { id: string; orderIndex: number; locked?: boolean }[];
  }[];
}

/** Stop ids per day id, in order. */
export type DayOrders = Record<string, string[]>;

export interface ReorderInput {
  tripId: string;
  dayId: string;
  orderedStopIds: string[];
  baseVersion: bigint;
}

export interface MoveInput {
  tripId: string;
  stopId: string;
  toDayId: string;
  toIndex: number;
  baseVersion: bigint;
}

/** A stop the traveller wants added; the rest is the server's to fill in. */
export interface NewStop {
  name: string;
  poiId?: string;
  notes?: string;
  latitude?: number;
  longitude?: number;
  address?: string;
}

export interface AddInput {
  tripId: string;
  dayId: string;
  stop: NewStop;
  baseVersion: bigint;
  /** Right after this stop of the day; unset appends. */
  afterStopId?: string;
}

export interface RemoveInput {
  tripId: string;
  dayId: string;
  stopId: string;
  baseVersion: bigint;
}

export interface LockInput {
  tripId: string;
  stopId: string;
  locked: boolean;
  baseVersion: bigint;
}

/** Which kind of change a problem was with. */
export type QueueChange = "reorder" | "move" | "add" | "remove" | "lock";

/** A stop that is on screen but not on the server yet. */
export interface PendingStop {
  /** Stands in for the stop's id until the server gives it one. */
  tempId: string;
  dayId: string;
  stop: NewStop;
}

/** What the traveller is told: the trip changed elsewhere, or the save just failed. */
export type ReorderProblem = "conflict" | "failed";

export interface ReorderQueueDeps<T extends QueueTrip> {
  /** ReorderStops. Resolves with the trip as saved. */
  reorder(input: ReorderInput): Promise<T>;
  /** MoveStop. Resolves with the trip as saved. */
  move(input: MoveInput): Promise<T>;
  /** AddStop, at the end of the day. Resolves with the trip as saved. Left out, `add` does nothing. */
  add?(input: AddInput): Promise<T>;
  /** RemoveStop. Resolves with the trip as saved. Left out, `remove` does nothing. */
  remove?(input: RemoveInput): Promise<T>;
  /** SetStopLocked. Resolves with the trip as saved. Left out, `lock` does nothing. */
  lock?(input: LockInput): Promise<T>;
  fetchTrip(tripId: string): Promise<T>;
  /** True for the server's "the trip changed underneath you" (FailedPrecondition). */
  isConflict(err: unknown): boolean;
  /**
   * True for the server's "there is no such stop". A removal or a lock that
   * gets it reads the trip again like a conflict does: a stop that is gone is
   * removed, and has nothing left to lock.
   */
  isGone?(err: unknown): boolean;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** The shown order may have changed. */
  onChange?(): void;
  /** The server's trip, from a save or from the refetch after a conflict. */
  onTrip?(trip: T): void;
  /** A change was given up on; the list already shows the server's order. */
  onProblem?(problem: ReorderProblem, change: QueueChange): void;
  /** How long after the last drop the save goes out. */
  delayMs?: number;
}

export interface ReorderQueue<T extends QueueTrip> {
  /** Every day's order as the screen should show it. */
  days(): DayOrders;
  /** One day's shown order; empty for a day the trip does not have. */
  order(dayId: string): string[];
  /** The traveller dropped a stop: this is the day's order now. */
  drop(dayId: string, orderedStopIds: readonly string[]): void;
  /** The traveller moved a stop to another day (or another place by index). */
  moveToDay(stopId: string, toDayId: string, toIndex: number): void;
  /**
   * The traveller added a stop to a day: right after `afterStopId` when that
   * stop is on the day, else at the end. It is in the shown order at once
   * under the id this answers with, and is saved in turn with the drops, so
   * the two can never be sent against the same version.
   */
  add(dayId: string, stop: NewStop, afterStopId?: string): string | undefined;
  /**
   * The traveller removed a stop. It leaves the shown order at once and is
   * removed in turn with the other changes, each on the version the one
   * before it saved. A stop that turns out to be gone already counts as
   * removed. Answers whether it was taken.
   */
  remove(stopId: string): boolean;
  /**
   * The traveller locked a stop in place, or let it go. It shows at once
   * (see `locks`) and is saved in turn with the other changes. Answers
   * whether it was taken.
   */
  lock(stopId: string, locked: boolean): boolean;
  /** The locks not saved yet, by stop id: laid over the server's. */
  locks(): Record<string, boolean>;
  /** Added stops the server has not answered for yet. */
  pending(): PendingStop[];
  /** A trip read from the server by someone else (a refetch on return to the tab). */
  serverChanged(trip: T): void;
  /** True while anything is unsaved or being saved. */
  busy(): boolean;
  /**
   * Sends what is waiting now instead of after the delay; call it on leaving
   * the screen. Resolves when nothing is left to save.
   */
  flush(): Promise<void>;
}

export const SAVE_DELAY_MS = 600;

type Op =
  | { kind: "reorder"; dayId: string; ids: string[] }
  | { kind: "move"; stopId: string; toDayId: string; toIndex: number }
  | { kind: "add"; dayId: string; tempId: string; stop: NewStop; afterStopId?: string }
  | { kind: "remove"; stopId: string }
  | { kind: "lock"; stopId: string; locked: boolean };

/**
 * The wanted order laid over what the server now has. Stops still in the day
 * take the wanted order. A stop the wanted order does not know (added
 * elsewhere) keeps its place after the stop it follows on the server. Stops
 * that are gone are dropped.
 */
export function reapplyOrder(wanted: readonly string[], server: readonly string[]): string[] {
  const onServer = new Set(server);
  const known = new Set(wanted);
  const result = wanted.filter((id, i) => onServer.has(id) && wanted.indexOf(id) === i);
  server.forEach((id, i) => {
    if (known.has(id)) return;
    // Its neighbour is already placed: it is either wanted or was just put in.
    const after = i === 0 ? -1 : result.indexOf(server[i - 1]);
    result.splice(after + 1, 0, id);
  });
  return result;
}

const ordersOf = (trip: QueueTrip): DayOrders =>
  Object.fromEntries(
    trip.days.map((d) => [
      d.id,
      [...d.stops].sort((a, b) => a.orderIndex - b.orderIndex).map((s) => s.id),
    ]),
  );

const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

const clamp = (n: number, max: number) => Math.max(0, Math.min(Math.trunc(n), max));

/** Where a move would put things, or nothing when it no longer makes sense. */
function moved(orders: DayOrders, op: Op & { kind: "move" }): DayOrders | undefined {
  const fromDayId = dayOf(orders, op.stopId);
  if (fromDayId === undefined || !(op.toDayId in orders)) return undefined;
  const next: DayOrders = {
    ...orders,
    [fromDayId]: orders[fromDayId].filter((id) => id !== op.stopId),
  };
  const target = [...next[op.toDayId]];
  target.splice(clamp(op.toIndex, target.length), 0, op.stopId);
  next[op.toDayId] = target;
  return next;
}

const dayOf = (orders: DayOrders, stopId: string) =>
  Object.keys(orders).find((id) => orders[id].includes(stopId));

/** The orders with one unsaved change on top. A change that no longer applies changes nothing. */
function withOp(orders: DayOrders, op: Op): DayOrders {
  if (op.kind === "lock") return orders;
  if (op.kind === "move") return moved(orders, op) ?? orders;
  if (op.kind === "remove") {
    const dayId = dayOf(orders, op.stopId);
    return dayId === undefined
      ? orders
      : { ...orders, [dayId]: orders[dayId].filter((id) => id !== op.stopId) };
  }
  if (!(op.dayId in orders)) return orders;
  if (op.kind === "add") {
    const day = orders[op.dayId];
    if (day.includes(op.tempId)) return orders;
    const after = op.afterStopId === undefined ? -1 : day.indexOf(op.afterStopId);
    return {
      ...orders,
      [op.dayId]:
        after < 0
          ? [...day, op.tempId]
          : [...day.slice(0, after + 1), op.tempId, ...day.slice(after + 1)],
    };
  }
  return { ...orders, [op.dayId]: reapplyOrder(op.ids, orders[op.dayId]) };
}

const GONE = new Error("The change no longer applies to the trip");

/** The same change with a stand-in id swapped for the stop's real one. */
function renamed(op: Op, from: string, to: string): Op {
  if (op.kind === "reorder") return { ...op, ids: op.ids.map((id) => (id === from ? to : id)) };
  if (op.kind === "add" && op.afterStopId === from) return { ...op, afterStopId: to };
  if ((op.kind === "move" || op.kind === "remove" || op.kind === "lock") && op.stopId === from) {
    return { ...op, stopId: to };
  }
  return op;
}

export function createReorderQueue<T extends QueueTrip>(
  initial: T,
  deps: ReorderQueueDeps<T>,
): ReorderQueue<T> {
  let server = initial;
  /** The change being saved right now. */
  let flying: Op | undefined;
  /** Changes not sent yet, oldest first. */
  let waiting: Op[] = [];
  let timer: unknown;
  /** The delay has passed (or was skipped): what is waiting may be sent. */
  let due = false;
  let whenIdle: (() => void)[] = [];
  let added = 0;

  const shown = (): DayOrders => {
    const ops = flying ? [flying, ...waiting] : waiting;
    return ops.reduce(withOp, ordersOf(server));
  };

  /** The call for a change against the server as it stands, or the trip itself when there is nothing to save. */
  const save = (op: Op): Promise<T> => {
    const orders = ordersOf(server);
    if (op.kind === "move") {
      const after = moved(orders, op);
      if (!after) return Promise.reject(GONE);
      if (Object.keys(orders).every((id) => sameOrder(orders[id], after[id]))) {
        return Promise.resolve(server);
      }
      return deps.move({
        tripId: server.id,
        stopId: op.stopId,
        toDayId: op.toDayId,
        toIndex: after[op.toDayId].indexOf(op.stopId),
        baseVersion: server.version,
      });
    }
    if (op.kind === "lock") {
      const stop = server.days.flatMap((d) => d.stops).find((st) => st.id === op.stopId);
      // Gone (removed elsewhere), or already so (a retry that did land): done.
      if (!stop || (stop.locked ?? false) === op.locked) return Promise.resolve(server);
      if (!deps.lock) return Promise.reject(GONE);
      return deps.lock({
        tripId: server.id,
        stopId: op.stopId,
        locked: op.locked,
        baseVersion: server.version,
      });
    }
    if (op.kind === "remove") {
      const dayId = dayOf(orders, op.stopId);
      // Already gone (removed elsewhere, or by a retry that did land): done.
      if (dayId === undefined) return Promise.resolve(server);
      if (!deps.remove) return Promise.reject(GONE);
      return deps.remove({
        tripId: server.id,
        dayId,
        stopId: op.stopId,
        baseVersion: server.version,
      });
    }
    if (!(op.dayId in orders)) return Promise.reject(GONE);
    if (op.kind === "add") {
      if (!deps.add) return Promise.reject(GONE);
      // The stop it was to follow may have gone meanwhile: then the end.
      const after = op.afterStopId;
      return deps.add({
        tripId: server.id,
        dayId: op.dayId,
        stop: op.stop,
        baseVersion: server.version,
        afterStopId: after !== undefined && orders[op.dayId].includes(after) ? after : undefined,
      });
    }
    const ids = reapplyOrder(op.ids, orders[op.dayId]);
    if (sameOrder(ids, orders[op.dayId])) return Promise.resolve(server);
    return deps.reorder({
      tripId: server.id,
      dayId: op.dayId,
      orderedStopIds: ids,
      baseVersion: server.version,
    });
  };

  /**
   * Takes on a trip the server answered with, unless a newer one has arrived
   * meanwhile (`serverChanged` during the call): the higher version is the
   * truth, and an older answer is neither kept nor passed on.
   */
  const take = (trip: T, taken: T[]) => {
    if (trip.version <= server.version) return;
    server = trip;
    taken.push(trip);
  };

  /**
   * Saves one change; on a conflict, refetches and tries once more. Never
   * throws: it answers with the trips the server sent and, when the change was
   * given up on, why.
   */
  const trySave = async (op: Op): Promise<{ trips: T[]; problem?: ReorderProblem }> => {
    const trips: T[] = [];
    let problem: ReorderProblem = "failed";
    try {
      let saved: T;
      try {
        saved = await save(op);
      } catch (err) {
        const stale = deps.isConflict(err);
        const gone = (op.kind === "remove" || op.kind === "lock") && deps.isGone?.(err);
        if (!stale && !gone) throw err;
        if (stale) problem = "conflict";
        take(await deps.fetchTrip(server.id), trips);
        saved = await save(op);
      }
      take(saved, trips);
      return { trips };
    } catch {
      return { trips, problem };
    }
  };

  const send = async (op: Op) => {
    flying = op;
    const before = op.kind === "add" ? new Set(ordersOf(server)[op.dayId]) : undefined;
    const { trips, problem } = await trySave(op);
    if (op.kind === "add" && before && !problem) {
      // The stop now has the server's id: a drop made while it was on its
      // way named it by its stand-in, and must go on meaning the same stop.
      // A stop added elsewhere in the same moment could be taken for it; the
      // order then puts ours where the server did, which is still the day's end.
      const fresh = (ordersOf(server)[op.dayId] ?? []).filter((id) => !before.has(id));
      const real = fresh.at(-1);
      if (real) waiting = waiting.map((w) => renamed(w, op.tempId, real));
    }
    // Given up or saved, the change is no longer on top: the list is the server's.
    flying = undefined;
    // The host is told only now, so a listener that throws cannot pass for a
    // failed save, and whatever it does the queue moves on.
    try {
      for (const trip of trips) deps.onTrip?.(trip);
      if (problem) deps.onProblem?.(problem, op.kind);
      deps.onChange?.();
    } finally {
      pump();
    }
  };

  function pump() {
    if (flying) return;
    if (waiting.length === 0) {
      due = false;
      const waiters = whenIdle;
      whenIdle = [];
      for (const done of waiters) done();
      return;
    }
    if (!due) return;
    const [next, ...rest] = waiting;
    waiting = rest;
    void send(next);
  }

  const schedule = () => {
    deps.clearTimer(timer);
    due = false;
    timer = deps.setTimer(() => {
      timer = undefined;
      due = true;
      pump();
    }, deps.delayMs ?? SAVE_DELAY_MS);
  };

  const enqueue = (op: Op) => {
    const last = waiting.at(-1);
    // Drops on the same day merge: only the latest order is worth saving.
    // So do locks of the same stop: only the last word counts.
    const same =
      (op.kind === "reorder" && last?.kind === "reorder" && last.dayId === op.dayId) ||
      (op.kind === "lock" && last?.kind === "lock" && last.stopId === op.stopId);
    if (same) {
      waiting = [...waiting.slice(0, -1), op];
    } else {
      waiting = [...waiting, op];
    }
    schedule();
    deps.onChange?.();
  };

  return {
    days: shown,
    order: (dayId) => shown()[dayId] ?? [],
    drop: (dayId, orderedStopIds) => enqueue({ kind: "reorder", dayId, ids: [...orderedStopIds] }),
    moveToDay: (stopId, toDayId, toIndex) => enqueue({ kind: "move", stopId, toDayId, toIndex }),
    add: (dayId, stop, afterStopId) => {
      if (!deps.add || !(dayId in ordersOf(server))) return undefined;
      const tempId = `new:${++added}`;
      enqueue({ kind: "add", dayId, tempId, stop, afterStopId });
      return tempId;
    },
    remove: (stopId) => {
      if (!deps.remove || dayOf(shown(), stopId) === undefined) return false;
      enqueue({ kind: "remove", stopId });
      return true;
    },
    lock: (stopId, locked) => {
      if (!deps.lock || dayOf(shown(), stopId) === undefined) return false;
      enqueue({ kind: "lock", stopId, locked });
      return true;
    },
    locks: () => {
      const out: Record<string, boolean> = {};
      for (const op of flying ? [flying, ...waiting] : waiting) {
        if (op.kind === "lock") out[op.stopId] = op.locked;
      }
      return out;
    },
    pending: () =>
      (flying ? [flying, ...waiting] : waiting).flatMap((op) =>
        op.kind === "add" ? [{ tempId: op.tempId, dayId: op.dayId, stop: op.stop }] : [],
      ),
    serverChanged: (trip) => {
      if (trip.id !== server.id || trip.version <= server.version) return;
      server = trip;
      deps.onChange?.();
    },
    busy: () => flying !== undefined || waiting.length > 0,
    flush: () => {
      deps.clearTimer(timer);
      timer = undefined;
      due = true;
      const drained = new Promise<void>((resolve) => whenIdle.push(resolve));
      pump();
      return drained;
    },
  };
}
