import { describe, expect, it } from "vite-plus/test";
import {
  createReorderQueue,
  reapplyOrder,
  type AddInput,
  type LockInput,
  type MoveInput,
  type QueueTrip,
  type RemoveInput,
  type ReorderInput,
  type ReorderProblem,
} from "./reorder-queue";

const trip = (version: number, days: Record<string, string[]>): QueueTrip => ({
  id: "t1",
  version: BigInt(version),
  days: Object.entries(days).map(([id, ids]) => ({
    id,
    // Stored out of order on purpose: the queue must sort by orderIndex.
    stops: ids.map((stopId, orderIndex) => ({ id: stopId, orderIndex })).reverse(),
  })),
});

class Conflict extends Error {}
class Missing extends Error {}

interface Call {
  kind: "reorder" | "move" | "add" | "remove" | "lock" | "fetch";
  input?: ReorderInput | MoveInput | AddInput | RemoveInput | LockInput;
  answer(trip: QueueTrip): Promise<void>;
  fail(err: Error): Promise<void>;
}

/** Lets what the queue chained on a settled call run. */
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** A queue over a server and a clock the test drives by hand. */
const setup = (initial: QueueTrip) => {
  const calls: Call[] = [];
  const trips: QueueTrip[] = [];
  const problems: ReorderProblem[] = [];
  const problemChanges: string[] = [];
  let changes = 0;
  let timer: (() => void) | undefined;
  let timersSet = 0;

  const call = (kind: Call["kind"], input?: Call["input"]) =>
    new Promise<QueueTrip>((resolve, reject) => {
      calls.push({
        kind,
        input,
        answer: async (t) => {
          resolve(t);
          await settle();
        },
        fail: async (err) => {
          reject(err);
          await settle();
        },
      });
    });

  const queue = createReorderQueue(initial, {
    reorder: (input) => call("reorder", input),
    move: (input) => call("move", input),
    add: (input) => call("add", input),
    remove: (input) => call("remove", input),
    lock: (input) => call("lock", input),
    fetchTrip: () => call("fetch"),
    isConflict: (err) => err instanceof Conflict,
    isGone: (err) => err instanceof Missing,
    setTimer: (run) => {
      timersSet++;
      timer = run;
      return run;
    },
    clearTimer: (handle) => {
      if (handle === timer) timer = undefined;
    },
    onChange: () => changes++,
    onTrip: (t) => trips.push(t),
    onProblem: (p, change) => {
      problems.push(p);
      problemChanges.push(change);
    },
  });

  return {
    queue,
    calls,
    trips,
    problems,
    problemChanges,
    changes: () => changes,
    timersSet: () => timersSet,
    /** The 600 ms pass. */
    tick: async () => {
      const run = timer;
      timer = undefined;
      run?.();
      await settle();
    },
    timerRunning: () => timer !== undefined,
  };
};

describe("reapplyOrder", () => {
  it("keeps the wanted order for stops still there", () => {
    expect(reapplyOrder(["c", "a", "b"], ["a", "b", "c"])).toEqual(["c", "a", "b"]);
  });

  it("drops stops that are gone", () => {
    expect(reapplyOrder(["c", "a", "b"], ["a", "c"])).toEqual(["c", "a"]);
  });

  it("keeps a stop added elsewhere after the stop it follows on the server", () => {
    expect(reapplyOrder(["c", "a", "b"], ["a", "x", "b", "c"])).toEqual(["c", "a", "x", "b"]);
    // Added at the very front: it has nothing to follow, so it stays first.
    expect(reapplyOrder(["c", "a", "b"], ["x", "a", "b", "c"])).toEqual(["x", "c", "a", "b"]);
    // Two added in a row stay together, in the server's order.
    expect(reapplyOrder(["b", "a"], ["a", "x", "y", "b"])).toEqual(["b", "a", "x", "y"]);
  });

  it("handles one added and one removed at once", () => {
    expect(reapplyOrder(["d", "a", "b", "c"], ["a", "b", "x", "d"])).toEqual(["d", "a", "b", "x"]);
  });
});

describe("createReorderQueue", () => {
  it("shows a drop at once and saves once, 600 ms after the last drop", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    expect(h.queue.order("d1")).toEqual(["a", "b", "c"]);

    h.queue.drop("d1", ["b", "a", "c"]);
    expect(h.queue.order("d1")).toEqual(["b", "a", "c"]);
    expect(h.changes()).toBe(1);
    h.queue.drop("d1", ["b", "c", "a"]);
    expect(h.timersSet()).toBe(2);
    expect(h.calls).toHaveLength(0);
    expect(h.queue.busy()).toBe(true);

    await h.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].input).toEqual({
      tripId: "t1",
      dayId: "d1",
      orderedStopIds: ["b", "c", "a"],
      baseVersion: 3n,
    });

    const saved = trip(4, { d1: ["b", "c", "a"] });
    await h.calls[0].answer(saved);
    expect(h.trips).toEqual([saved]);
    expect(h.queue.order("d1")).toEqual(["b", "c", "a"]);
    expect(h.queue.busy()).toBe(false);
    expect(h.problems).toEqual([]);
  });

  it("makes no call for a drop that ends where the server already is", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    h.queue.drop("d1", ["b", "a"]);
    h.queue.drop("d1", ["a", "b"]);
    await h.tick();
    expect(h.calls).toHaveLength(0);
    expect(h.queue.busy()).toBe(false);
  });

  it("never has two saves in flight: drops during a save go into the next one", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["b", "a", "c"]);
    await h.tick();
    expect(h.calls).toHaveLength(1);

    // Two more drops while the first save is out, and their delay passes.
    h.queue.drop("d1", ["b", "c", "a"]);
    h.queue.drop("d1", ["c", "b", "a"]);
    await h.tick();
    expect(h.calls).toHaveLength(1);

    await h.calls[0].answer(trip(4, { d1: ["b", "a", "c"] }));
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].input).toMatchObject({ orderedStopIds: ["c", "b", "a"], baseVersion: 4n });

    await h.calls[1].answer(trip(5, { d1: ["c", "b", "a"] }));
    expect(h.calls).toHaveLength(2);
    expect(h.queue.order("d1")).toEqual(["c", "b", "a"]);
  });

  it("waits out the delay for a drop made during a save that answers early", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["b", "a", "c"]);
    await h.tick();
    h.queue.drop("d1", ["c", "b", "a"]);
    await h.calls[0].answer(trip(4, { d1: ["b", "a", "c"] }));
    expect(h.calls).toHaveLength(1);
    await h.tick();
    expect(h.calls).toHaveLength(2);
  });

  it("does not jump back when an answer arrives while a newer drop is unsaved", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["b", "a", "c"]);
    await h.tick();
    h.queue.drop("d1", ["c", "b", "a"]);
    await h.calls[0].answer(trip(4, { d1: ["b", "a", "c"] }));
    expect(h.queue.order("d1")).toEqual(["c", "b", "a"]);
  });

  it("keeps an unsaved drop on top of a trip that arrives from elsewhere", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["c", "a", "b"]);
    // A refetch on returning to the tab: someone added x after a.
    h.queue.serverChanged(trip(7, { d1: ["a", "x", "b", "c"] }));
    expect(h.queue.order("d1")).toEqual(["c", "a", "x", "b"]);
    await h.tick();
    expect(h.calls[0].input).toMatchObject({
      orderedStopIds: ["c", "a", "x", "b"],
      baseVersion: 7n,
    });
    // An older trip arriving late changes nothing.
    h.queue.serverChanged(trip(5, { d1: ["a", "b", "c"] }));
    expect(h.queue.order("d1")).toEqual(["c", "a", "x", "b"]);
  });

  it("keeps a newer trip that arrived during a save over the save's older answer", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["b", "a", "c"]);
    await h.tick();
    // Read elsewhere while the save is out, and already ahead of what the save will answer.
    h.queue.serverChanged(trip(8, { d1: ["b", "a", "c", "x"] }));
    await h.calls[0].answer(trip(4, { d1: ["b", "a", "c"] }));

    expect(h.queue.order("d1")).toEqual(["b", "a", "c", "x"]);
    expect(h.trips).toEqual([]);
    h.queue.drop("d1", ["x", "b", "a", "c"]);
    await h.tick();
    expect(h.calls[1].input).toMatchObject({ baseVersion: 8n });
  });

  it("keeps a newer trip that arrived during the refetch after a conflict", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["c", "a", "b"]);
    await h.tick();
    await h.calls[0].fail(new Conflict());
    h.queue.serverChanged(trip(12, { d1: ["a", "b", "c", "y"] }));
    await h.calls[1].answer(trip(9, { d1: ["a", "b", "c"] }));

    expect(h.trips).toEqual([]);
    // y follows c on the server, so it follows c in the replayed order.
    expect(h.calls[2].input).toMatchObject({
      orderedStopIds: ["c", "y", "a", "b"],
      baseVersion: 12n,
    });
  });

  it("on a conflict refetches, re-applies the wanted order once and saves again", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c", "d"] }));
    h.queue.drop("d1", ["d", "a", "b", "c"]);
    await h.tick();
    await h.calls[0].fail(new Conflict());
    expect(h.calls.map((c) => c.kind)).toEqual(["reorder", "fetch"]);

    // Elsewhere: x was added after b, and c was removed.
    const fresh = trip(9, { d1: ["a", "b", "x", "d"] });
    await h.calls[1].answer(fresh);
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2].input).toEqual({
      tripId: "t1",
      dayId: "d1",
      orderedStopIds: ["d", "a", "b", "x"],
      baseVersion: 9n,
    });
    expect(h.queue.order("d1")).toEqual(["d", "a", "b", "x"]);

    const saved = trip(10, { d1: ["d", "a", "b", "x"] });
    await h.calls[2].answer(saved);
    expect(h.trips).toEqual([fresh, saved]);
    expect(h.problems).toEqual([]);
    expect(h.queue.order("d1")).toEqual(["d", "a", "b", "x"]);
  });

  it("shows the server's order and says so when the retry fails too", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["c", "a", "b"]);
    await h.tick();
    await h.calls[0].fail(new Conflict());
    await h.calls[1].answer(trip(9, { d1: ["b", "a", "c"] }));
    await h.calls[2].fail(new Conflict());

    // Once means once: no second refetch, no third save.
    expect(h.calls.map((c) => c.kind)).toEqual(["reorder", "fetch", "reorder"]);
    expect(h.problems).toEqual(["conflict"]);
    expect(h.queue.order("d1")).toEqual(["b", "a", "c"]);
    expect(h.queue.busy()).toBe(false);
  });

  it("counts a refetch that fails as a failed retry", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["c", "a", "b"]);
    await h.tick();
    await h.calls[0].fail(new Conflict());
    await h.calls[1].fail(new Error("offline"));
    expect(h.calls).toHaveLength(2);
    expect(h.problems).toEqual(["conflict"]);
    expect(h.queue.order("d1")).toEqual(["a", "b", "c"]);
  });

  it("reverts to the last server order on any other failure", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["c", "a", "b"]);
    await h.tick();
    await h.calls[0].fail(new Error("500"));
    expect(h.calls).toHaveLength(1);
    expect(h.problems).toEqual(["failed"]);
    expect(h.queue.order("d1")).toEqual(["a", "b", "c"]);
  });

  it("tries a drop made during a failing save on its own", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["b", "a", "c"]);
    await h.tick();
    h.queue.drop("d1", ["b", "c", "a"]);
    await h.calls[0].fail(new Error("500"));

    // The later drop is neither lost nor flashed away.
    expect(h.problems).toEqual(["failed"]);
    expect(h.queue.order("d1")).toEqual(["b", "c", "a"]);

    await h.tick();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].input).toMatchObject({ orderedStopIds: ["b", "c", "a"], baseVersion: 3n });
    await h.calls[1].answer(trip(4, { d1: ["b", "c", "a"] }));
    expect(h.queue.order("d1")).toEqual(["b", "c", "a"]);
  });

  it("sends a later drop as the list the traveller last saw, the failed change included", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c", "d"] }));
    h.queue.drop("d1", ["d", "a", "b", "c"]);
    await h.tick();
    // Made on top of the first drop, while it was being saved: b and c swap.
    h.queue.drop("d1", ["d", "a", "c", "b"]);
    await h.calls[0].fail(new Error("500"));
    expect(h.queue.order("d1")).toEqual(["d", "a", "c", "b"]);
    await h.tick();
    // A drop is a whole order, so it carries d's move with it.
    expect(h.calls[1].input).toMatchObject({ orderedStopIds: ["d", "a", "c", "b"] });
  });

  it("flushes a waiting save at once on leaving", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["c", "a", "b"]);
    let drained = false;
    const leaving = h.queue.flush().then(() => (drained = true));
    await settle();
    expect(h.calls).toHaveLength(1);
    expect(h.timerRunning()).toBe(false);
    expect(drained).toBe(false);
    await h.calls[0].answer(trip(4, { d1: ["c", "a", "b"] }));
    await leaving;
    expect(drained).toBe(true);
  });

  it("flushes what is left after a save already in flight, then resolves", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["b", "a", "c"]);
    await h.tick();
    h.queue.drop("d1", ["c", "b", "a"]);
    let drained = false;
    const leaving = h.queue.flush().then(() => (drained = true));
    await settle();
    expect(h.calls).toHaveLength(1);

    await h.calls[0].answer(trip(4, { d1: ["b", "a", "c"] }));
    expect(h.calls).toHaveLength(2);
    expect(drained).toBe(false);
    await h.calls[1].answer(trip(5, { d1: ["c", "b", "a"] }));
    await leaving;
    expect(drained).toBe(true);
  });

  it("resolves a flush with nothing to save straight away", async () => {
    const h = setup(trip(3, { d1: ["a"] }));
    await h.queue.flush();
    expect(h.calls).toHaveLength(0);
  });

  it("sends a move to another day through the same queue, in order", async () => {
    const h = setup(trip(3, { d1: ["a", "b"], d2: ["c", "d"] }));
    h.queue.moveToDay("a", "d2", 1);
    expect(h.queue.days()).toEqual({ d1: ["b"], d2: ["c", "a", "d"] });
    h.queue.drop("d2", ["a", "d", "c"]);
    expect(h.queue.order("d2")).toEqual(["a", "d", "c"]);

    await h.tick();
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({
      kind: "move",
      input: { tripId: "t1", stopId: "a", toDayId: "d2", toIndex: 1, baseVersion: 3n },
    });
    await h.calls[0].answer(trip(4, { d1: ["b"], d2: ["c", "a", "d"] }));
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1]).toMatchObject({
      kind: "reorder",
      input: { dayId: "d2", orderedStopIds: ["a", "d", "c"], baseVersion: 4n },
    });
    await h.calls[1].answer(trip(5, { d1: ["b"], d2: ["a", "d", "c"] }));
    expect(h.queue.days()).toEqual({ d1: ["b"], d2: ["a", "d", "c"] });
  });

  it("replays a move after a conflict with its index fitted to the day", async () => {
    const h = setup(trip(3, { d1: ["a", "b"], d2: ["c", "d", "e"] }));
    h.queue.moveToDay("a", "d2", 3);
    await h.tick();
    await h.calls[0].fail(new Conflict());
    // The target day lost two stops elsewhere.
    await h.calls[1].answer(trip(9, { d1: ["a", "b"], d2: ["c"] }));
    expect(h.calls[2]).toMatchObject({
      kind: "move",
      input: { stopId: "a", toDayId: "d2", toIndex: 1, baseVersion: 9n },
    });
  });

  it("gives up a move whose stop or day is gone after the refetch", async () => {
    const h = setup(trip(3, { d1: ["a", "b"], d2: ["c"] }));
    h.queue.moveToDay("a", "d2", 0);
    await h.tick();
    await h.calls[0].fail(new Conflict());
    await h.calls[1].answer(trip(9, { d1: ["a", "b"] }));
    expect(h.calls).toHaveLength(2);
    expect(h.problems).toEqual(["conflict"]);
    expect(h.queue.days()).toEqual({ d1: ["a", "b"] });
  });

  it("shows an added stop at once and saves it at the end of the day", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    const tempId = h.queue.add("d1", { name: "Café", poiId: "p9" })!;
    expect(h.queue.order("d1")).toEqual(["a", "b", tempId]);
    expect(h.queue.pending()).toEqual([
      { tempId, dayId: "d1", stop: { name: "Café", poiId: "p9" } },
    ]);
    await h.tick();
    expect(h.calls[0].kind).toBe("add");
    expect(h.calls[0].input).toEqual({
      tripId: "t1",
      dayId: "d1",
      stop: { name: "Café", poiId: "p9" },
      baseVersion: 3n,
    });
    await h.calls[0].answer(trip(4, { d1: ["a", "b", "s9"] }));
    expect(h.queue.order("d1")).toEqual(["a", "b", "s9"]);
    expect(h.queue.pending()).toEqual([]);
    expect(h.queue.busy()).toBe(false);
  });

  it("shows and saves an added stop right after the stop it is to follow", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    const tempId = h.queue.add("d1", { name: "Café" }, "a")!;
    expect(h.queue.order("d1")).toEqual(["a", tempId, "b", "c"]);
    await h.tick();
    expect((h.calls[0].input as AddInput).afterStopId).toBe("a");
    await h.calls[0].answer(trip(4, { d1: ["a", "s9", "b", "c"] }));
    expect(h.queue.order("d1")).toEqual(["a", "s9", "b", "c"]);
  });

  it("adds at the end when the stop it was to follow is gone", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    h.queue.remove("a");
    const tempId = h.queue.add("d1", { name: "Café" }, "a")!;
    expect(h.queue.order("d1")).toEqual(["b", tempId]);
    await h.tick();
    await h.calls[0].answer(trip(4, { d1: ["b"] }));
    expect(h.calls[1].kind).toBe("add");
    expect((h.calls[1].input as AddInput).afterStopId).toBeUndefined();
  });

  it("follows a stop still being added, under its real id once saved", async () => {
    const h = setup(trip(3, { d1: ["a"] }));
    const first = h.queue.add("d1", { name: "Café" })!;
    const second = h.queue.add("d1", { name: "Bar" }, first)!;
    expect(h.queue.order("d1")).toEqual(["a", first, second]);
    await h.tick();
    await h.calls[0].answer(trip(4, { d1: ["a", "s9"] }));
    expect((h.calls[1].input as AddInput).afterStopId).toBe("s9");
  });

  it("sends an add made during a pending reorder after it, on the version the reorder saved", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.drop("d1", ["c", "a", "b"]);
    await h.tick();
    expect(h.calls.map((c) => c.kind)).toEqual(["reorder"]);

    const tempId = h.queue.add("d1", { name: "Café" })!;
    expect(h.queue.order("d1")).toEqual(["c", "a", "b", tempId]);
    await h.tick();
    // Never two at a time: the add waits for the reorder's answer.
    expect(h.calls).toHaveLength(1);

    await h.calls[0].answer(trip(4, { d1: ["c", "a", "b"] }));
    expect(h.calls.map((c) => c.kind)).toEqual(["reorder", "add"]);
    expect((h.calls[1].input as AddInput).baseVersion).toBe(4n);
    await h.calls[1].answer(trip(5, { d1: ["c", "a", "b", "s9"] }));
    expect(h.queue.order("d1")).toEqual(["c", "a", "b", "s9"]);
    expect(h.problems).toEqual([]);
  });

  it("keeps a drop of a stop that is still being added, under its real id", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    const tempId = h.queue.add("d1", { name: "Café" })!;
    await h.tick();
    h.queue.drop("d1", [tempId, "a", "b"]);
    expect(h.queue.order("d1")).toEqual([tempId, "a", "b"]);
    await h.calls[0].answer(trip(4, { d1: ["a", "b", "s9"] }));
    expect(h.queue.order("d1")).toEqual(["s9", "a", "b"]);
    await h.tick();
    expect(h.calls[1].input).toEqual({
      tripId: "t1",
      dayId: "d1",
      orderedStopIds: ["s9", "a", "b"],
      baseVersion: 4n,
    });
  });

  it("on a conflict refetches and adds again on the trip as it now is", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    h.queue.add("d1", { name: "Café" });
    await h.tick();
    await h.calls[0].fail(new Conflict());
    const fresh = trip(7, { d1: ["b", "a", "x"] });
    await h.calls[1].answer(fresh);
    expect(h.calls.map((c) => c.kind)).toEqual(["add", "fetch", "add"]);
    expect((h.calls[2].input as AddInput).baseVersion).toBe(7n);
    const saved = trip(8, { d1: ["b", "a", "x", "s9"] });
    await h.calls[2].answer(saved);
    expect(h.queue.order("d1")).toEqual(["b", "a", "x", "s9"]);
    expect(h.trips).toEqual([fresh, saved]);
    expect(h.problems).toEqual([]);
  });

  it("takes an add that fails off the list and says which change it was", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    const kinds: string[] = [];
    const q = createReorderQueue(trip(3, { d1: ["a", "b"] }), {
      reorder: () => Promise.reject(new Error("no")),
      move: () => Promise.reject(new Error("no")),
      add: () => Promise.reject(new Error("offline")),
      fetchTrip: () => Promise.reject(new Error("no")),
      isConflict: () => false,
      setTimer: (run) => run,
      clearTimer: () => {},
      onProblem: (_p, change) => kinds.push(change),
    });
    q.add("d1", { name: "Café" });
    await q.flush();
    expect(q.order("d1")).toEqual(["a", "b"]);
    expect(q.pending()).toEqual([]);
    expect(kinds).toEqual(["add"]);
    expect(h.queue.add("nope", { name: "x" })).toBeUndefined();
  });

  it("takes a removed stop off the list at once and removes it through the queue", async () => {
    const s = setup(trip(1, { d1: ["a", "b", "c"] }));
    expect(s.queue.remove("b")).toBe(true);
    expect(s.queue.order("d1")).toEqual(["a", "c"]);
    expect(s.queue.busy()).toBe(true);
    expect(s.calls).toHaveLength(0);

    await s.tick();
    expect(s.calls.map((c) => c.kind)).toEqual(["remove"]);
    expect(s.calls[0].input).toEqual({ tripId: "t1", dayId: "d1", stopId: "b", baseVersion: 1n });
    await s.calls[0].answer(trip(2, { d1: ["a", "c"] }));
    expect(s.queue.order("d1")).toEqual(["a", "c"]);
    expect(s.queue.busy()).toBe(false);
    expect(s.problems).toEqual([]);
  });

  it("sends the second of two quick removes on the version the first one saved", async () => {
    const s = setup(trip(1, { d1: ["a", "b", "c"] }));
    s.queue.remove("a");
    s.queue.remove("b");
    expect(s.queue.order("d1")).toEqual(["c"]);
    await s.tick();
    expect(s.calls).toHaveLength(1);
    await s.calls[0].answer(trip(2, { d1: ["b", "c"] }));
    expect(s.calls.map((c) => c.kind)).toEqual(["remove", "remove"]);
    expect(s.calls[1].input).toEqual({ tripId: "t1", dayId: "d1", stopId: "b", baseVersion: 2n });
    await s.calls[1].answer(trip(3, { d1: ["c"] }));
    expect(s.queue.order("d1")).toEqual(["c"]);
    expect(s.problems).toEqual([]);
  });

  it("removes after a pending reorder, never against the same version", async () => {
    const s = setup(trip(1, { d1: ["a", "b", "c"] }));
    s.queue.drop("d1", ["c", "a", "b"]);
    s.queue.remove("a");
    expect(s.queue.order("d1")).toEqual(["c", "b"]);
    await s.tick();
    expect(s.calls.map((c) => c.kind)).toEqual(["reorder"]);
    await s.calls[0].answer(trip(2, { d1: ["c", "a", "b"] }));
    expect(s.calls.map((c) => c.kind)).toEqual(["reorder", "remove"]);
    expect((s.calls[1].input as RemoveInput).baseVersion).toBe(2n);
  });

  it("on a conflict refetches and removes again on the version it then has", async () => {
    const s = setup(trip(1, { d1: ["a", "b"] }));
    s.queue.remove("a");
    await s.tick();
    await s.calls[0].fail(new Conflict());
    expect(s.calls.map((c) => c.kind)).toEqual(["remove", "fetch"]);
    await s.calls[1].answer(trip(5, { d1: ["a", "x", "b"] }));
    expect(s.calls.map((c) => c.kind)).toEqual(["remove", "fetch", "remove"]);
    expect((s.calls[2].input as RemoveInput).baseVersion).toBe(5n);
    await s.calls[2].answer(trip(6, { d1: ["x", "b"] }));
    expect(s.queue.order("d1")).toEqual(["x", "b"]);
    expect(s.problems).toEqual([]);
  });

  it("counts a stop that is already gone after the refetch as removed", async () => {
    const s = setup(trip(1, { d1: ["a", "b"] }));
    s.queue.remove("a");
    await s.tick();
    await s.calls[0].fail(new Conflict());
    await s.calls[1].answer(trip(5, { d1: ["b"] }));
    // Nothing more to send, and nothing to tell the traveller.
    expect(s.calls.map((c) => c.kind)).toEqual(["remove", "fetch"]);
    expect(s.problems).toEqual([]);
    expect(s.queue.order("d1")).toEqual(["b"]);
    expect(s.queue.busy()).toBe(false);
  });

  it("makes no call for a stop that left before the removal's turn came", async () => {
    const s = setup(trip(1, { d1: ["a", "b"] }));
    s.queue.remove("a");
    s.queue.serverChanged(trip(2, { d1: ["b"] }));
    await s.tick();
    expect(s.calls).toHaveLength(0);
    expect(s.problems).toEqual([]);
  });

  it("puts the stop back and says so when the removal fails", async () => {
    const s = setup(trip(1, { d1: ["a", "b"] }));
    s.queue.remove("a");
    await s.tick();
    await s.calls[0].fail(new Error("boom"));
    expect(s.queue.order("d1")).toEqual(["a", "b"]);
    expect(s.problems).toEqual(["failed"]);
    expect(s.problemChanges).toEqual(["remove"]);
  });

  it("reads the trip again when the server says the stop is not there", async () => {
    const s = setup(trip(1, { d1: ["a", "b"] }));
    s.queue.remove("a");
    await s.tick();
    await s.calls[0].fail(new Missing());
    expect(s.calls.map((c) => c.kind)).toEqual(["remove", "fetch"]);
    await s.calls[1].answer(trip(2, { d1: ["b"] }));
    expect(s.problems).toEqual([]);
    expect(s.queue.order("d1")).toEqual(["b"]);
  });

  it("does not take a second removal of a stop already on its way out", () => {
    const s = setup(trip(1, { d1: ["a", "b"] }));
    expect(s.queue.remove("a")).toBe(true);
    expect(s.queue.remove("a")).toBe(false);
    expect(s.queue.remove("nope")).toBe(false);
  });

  it("answers for a day it does not have with an empty order", () => {
    const h = setup(trip(3, { d1: ["a"] }));
    expect(h.queue.order("nope")).toEqual([]);
  });
});

/** The same trip with these stops locked. */
const locked = (t: QueueTrip, ids: string[]): QueueTrip => ({
  ...t,
  days: t.days.map((d) => ({
    ...d,
    stops: d.stops.map((st) => ({ ...st, locked: ids.includes(st.id) })),
  })),
});

describe("createReorderQueue: locks", () => {
  it("shows a lock at once and saves it on the latest version", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    expect(h.queue.lock("b", true)).toBe(true);
    expect(h.queue.locks()).toEqual({ b: true });
    expect(h.queue.order("d1")).toEqual(["a", "b", "c"]);

    await h.tick();
    expect(h.calls.map((c) => c.kind)).toEqual(["lock"]);
    expect(h.calls[0].input).toEqual({ tripId: "t1", stopId: "b", locked: true, baseVersion: 3n });
    // Still shown while on its way.
    expect(h.queue.locks()).toEqual({ b: true });

    await h.calls[0].answer(locked(trip(4, { d1: ["a", "b", "c"] }), ["b"]));
    expect(h.queue.locks()).toEqual({});
    expect(h.trips.map((t) => t.version)).toEqual([4n]);
    expect(h.queue.busy()).toBe(false);
  });

  it("keeps only the last word for one stop", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    h.queue.lock("a", true);
    h.queue.lock("a", false);
    expect(h.queue.locks()).toEqual({ a: false });
    await h.tick();
    // Already unlocked on the server: nothing to send.
    expect(h.calls).toHaveLength(0);
    expect(h.queue.busy()).toBe(false);
  });

  it("saves a lock and a drop in turn, each on the version the one before saved", async () => {
    const h = setup(trip(3, { d1: ["a", "b", "c"] }));
    h.queue.lock("c", true);
    h.queue.drop("d1", ["c", "a", "b"]);
    await h.tick();
    expect(h.calls[0].kind).toBe("lock");
    await h.calls[0].answer(locked(trip(4, { d1: ["a", "b", "c"] }), ["c"]));
    expect(h.calls[1].kind).toBe("reorder");
    expect((h.calls[1].input as ReorderInput).baseVersion).toBe(4n);
  });

  it("counts a stop that is gone as done, after reading the trip again", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    h.queue.lock("b", true);
    await h.tick();
    await h.calls[0].fail(new Missing());
    expect(h.calls[1].kind).toBe("fetch");
    await h.calls[1].answer(trip(5, { d1: ["a"] }));
    expect(h.calls).toHaveLength(2);
    expect(h.problems).toEqual([]);
    expect(h.queue.busy()).toBe(false);
  });

  it("puts the lock back and says so when the save fails", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    h.queue.lock("a", true);
    await h.tick();
    await h.calls[0].fail(new Error("offline"));
    expect(h.queue.locks()).toEqual({});
    expect(h.problems).toEqual(["failed"]);
    expect(h.problemChanges).toEqual(["lock"]);
  });

  it("retries once on a conflict, against the trip read again", async () => {
    const h = setup(trip(3, { d1: ["a", "b"] }));
    h.queue.lock("a", true);
    await h.tick();
    await h.calls[0].fail(new Conflict());
    await h.calls[1].answer(trip(6, { d1: ["b", "a"] }));
    expect(h.calls[2].kind).toBe("lock");
    expect((h.calls[2].input as LockInput).baseVersion).toBe(6n);
    await h.calls[2].answer(locked(trip(7, { d1: ["b", "a"] }), ["a"]));
    expect(h.problems).toEqual([]);
  });

  it("takes no lock for a stop the day does not have", () => {
    const h = setup(trip(3, { d1: ["a"] }));
    expect(h.queue.lock("zz", true)).toBe(false);
    expect(h.queue.busy()).toBe(false);
  });
});
