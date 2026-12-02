import { describe, expect, it } from "vite-plus/test";
import { Code, ConnectError } from "@connectrpc/connect";
import { createMarks, isOfflineError, type MarkInput } from "./marks";
import type { KeyValueStore } from "./origin";
import type { StopStatus } from "./types";

class Offline extends Error {}

const KEY = "loci.liveday.marks.v1:t1";

const memory = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
};

const broken: KeyValueStore = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("quota");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
};

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

interface Call {
  input: MarkInput;
  ok(): Promise<void>;
  fail(err: Error): Promise<void>;
}

/** Marks over a MarkStop the test answers by hand. */
const setup = (store: KeyValueStore = memory()) => {
  const calls: Call[] = [];
  const saved: [string, StopStatus][] = [];
  const refused: [string, StopStatus][] = [];
  let changes = 0;
  const marks = createMarks({
    tripId: "t1",
    store,
    isOffline: (err) => err instanceof Offline,
    mark: (input) =>
      new Promise<void>((resolve, reject) => {
        calls.push({
          input,
          ok: async () => {
            resolve();
            await settle();
          },
          fail: async (err) => {
            reject(err);
            await settle();
          },
        });
      }),
    onChange: () => changes++,
    onSaved: (stopId, status) => saved.push([stopId, status]),
    onRefused: (stopId, status) => refused.push([stopId, status]),
  });
  return { marks, calls, saved, refused, changes: () => changes };
};

describe("createMarks", () => {
  it("shows a tick at once, sends it, and hands it to the host when saved", async () => {
    const h = setup();
    expect(h.marks.shown("a", "open")).toBe("open");
    h.marks.set("d1", "a", "done");
    expect(h.marks.shown("a", "open")).toBe("done");
    expect(h.changes()).toBe(1);
    expect(h.calls.map((c) => c.input)).toEqual([
      { tripId: "t1", dayId: "d1", stopId: "a", status: "done" },
    ]);

    await h.calls[0].ok();
    expect(h.saved).toEqual([["a", "done"]]);
    // From here the server's word is shown again; the host has the tick.
    expect(h.marks.shown("a", "done")).toBe("done");
    expect(h.marks.shown("a", "open")).toBe("open");
    expect(h.marks.kept()).toBe(0);
  });

  it("takes a refused tick back and says so", async () => {
    const h = setup();
    h.marks.set("d1", "a", "skipped");
    await h.calls[0].fail(new Error("permission denied"));
    expect(h.refused).toEqual([["a", "skipped"]]);
    expect(h.saved).toEqual([]);
    expect(h.marks.shown("a", "open")).toBe("open");
    expect(h.marks.kept()).toBe(0);
  });

  it("keeps a tick that failed offline on the device and still shows it", async () => {
    const store = memory();
    const h = setup(store);
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    expect(h.refused).toEqual([]);
    expect(h.marks.shown("a", "open")).toBe("done");
    expect(h.marks.kept()).toBe(1);
    expect(JSON.parse(store.data.get(KEY)!)).toEqual({ a: { dayId: "d1", status: "done" } });
  });

  it("stores a tick as soon as it is set and clears it once the server has answered", async () => {
    const store = memory();
    const h = setup(store);
    h.marks.set("d1", "a", "done");
    h.marks.set("d1", "b", "skipped");
    expect(JSON.parse(store.data.get(KEY)!)).toEqual({
      a: { dayId: "d1", status: "done" },
      b: { dayId: "d1", status: "skipped" },
    });
    // On their way is not the same as waiting for a connection.
    expect(h.marks.kept()).toBe(0);

    await h.calls[0].ok();
    expect(JSON.parse(store.data.get(KEY)!)).toEqual({ b: { dayId: "d1", status: "skipped" } });
    await h.calls[1].fail(new Error("refused"));
    expect(store.data.has(KEY)).toBe(false);
  });

  it("sends a tick whose page was closed during a slow request, on opening again", async () => {
    const store = memory();
    const closed = setup(store);
    closed.marks.set("d1", "a", "done");
    // The request never answers: the page is gone.

    const reopened = setup(store);
    expect(reopened.marks.shown("a", "open")).toBe("done");
    expect(reopened.marks.kept()).toBe(1);
    const flushing = reopened.marks.flush();
    await settle();
    expect(reopened.calls.map((c) => c.input)).toEqual([
      { tripId: "t1", dayId: "d1", stopId: "a", status: "done" },
    ]);
    await reopened.calls[0].ok();
    await flushing;
    expect(store.data.has(KEY)).toBe(false);
    expect(reopened.marks.kept()).toBe(0);
  });

  it("sends kept ticks later, and forgets them once saved", async () => {
    const store = memory();
    const h = setup(store);
    h.marks.set("d1", "a", "done");
    h.marks.set("d1", "b", "skipped");
    await h.calls[0].fail(new Offline());
    await h.calls[1].fail(new Offline());
    expect(h.marks.kept()).toBe(2);

    const flushing = h.marks.flush();
    await settle();
    expect(h.calls).toHaveLength(4);
    await h.calls[2].ok();
    await h.calls[3].ok();
    await flushing;
    expect(h.saved).toEqual([
      ["a", "done"],
      ["b", "skipped"],
    ]);
    expect(h.marks.kept()).toBe(0);
    expect(store.data.has(KEY)).toBe(false);
  });

  it("lets the last state per stop win while offline", async () => {
    const store = memory();
    const h = setup(store);
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    h.marks.set("d1", "a", "skipped");
    await h.calls[1].fail(new Offline());
    h.marks.set("d1", "a", "open");
    await h.calls[2].fail(new Offline());
    expect(h.marks.kept()).toBe(1);
    expect(JSON.parse(store.data.get(KEY)!)).toEqual({ a: { dayId: "d1", status: "open" } });

    void h.marks.flush();
    await settle();
    expect(h.calls).toHaveLength(4);
    expect(h.calls[3].input.status).toBe("open");
  });

  it("keeps a kept tick when the later send fails offline again", async () => {
    const h = setup();
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    const flushing = h.marks.flush();
    await settle();
    await h.calls[1].fail(new Offline());
    await flushing;
    expect(h.marks.kept()).toBe(1);
    expect(h.marks.shown("a", "open")).toBe("done");
  });

  it("drops a kept tick the server refuses when it is finally sent", async () => {
    const store = memory();
    const h = setup(store);
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    void h.marks.flush();
    await settle();
    await h.calls[1].fail(new Error("not the owner"));
    expect(h.refused).toEqual([["a", "done"]]);
    expect(h.marks.kept()).toBe(0);
    expect(store.data.has(KEY)).toBe(false);
    expect(h.marks.shown("a", "open")).toBe("open");
  });

  it("does not send twice when flush is called twice", async () => {
    const h = setup();
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    void h.marks.flush();
    void h.marks.flush();
    await settle();
    expect(h.calls).toHaveLength(2);
  });

  it("restores kept ticks after a reload", async () => {
    const store = memory();
    const first = setup(store);
    first.marks.set("d1", "a", "done");
    await first.calls[0].fail(new Offline());

    const second = setup(store);
    expect(second.marks.kept()).toBe(1);
    expect(second.marks.shown("a", "open")).toBe("done");
    void second.marks.flush();
    await settle();
    expect(second.calls[0].input).toEqual({
      tripId: "t1",
      dayId: "d1",
      stopId: "a",
      status: "done",
    });
  });

  it("sends one tick per stop at a time, then the latest", async () => {
    const h = setup();
    h.marks.set("d1", "a", "done");
    h.marks.set("d1", "a", "skipped");
    h.marks.set("d1", "a", "open");
    expect(h.calls).toHaveLength(1);
    expect(h.marks.shown("a", "open")).toBe("open");

    await h.calls[0].ok();
    // The host learns what the server now holds; the newer tick stays on top.
    expect(h.saved).toEqual([["a", "done"]]);
    expect(h.marks.shown("a", "done")).toBe("open");
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].input.status).toBe("open");
    await h.calls[1].ok();
    expect(h.saved).toEqual([
      ["a", "done"],
      ["a", "open"],
    ]);
  });

  it("tries a newer tick on its own when the one before it is refused", async () => {
    const h = setup();
    h.marks.set("d1", "a", "done");
    h.marks.set("d1", "a", "skipped");
    await h.calls[0].fail(new Error("refused"));
    expect(h.refused).toEqual([]);
    expect(h.marks.shown("a", "open")).toBe("skipped");
    expect(h.calls[1].input.status).toBe("skipped");
    await h.calls[1].ok();
    expect(h.saved).toEqual([["a", "skipped"]]);
  });

  it("ticks different stops side by side", () => {
    const h = setup();
    h.marks.set("d1", "a", "done");
    h.marks.set("d1", "b", "done");
    expect(h.calls.map((c) => c.input.stopId)).toEqual(["a", "b"]);
  });

  it("works when storage throws, and ignores an outbox it cannot read", async () => {
    const h = setup(broken);
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    expect(h.marks.kept()).toBe(1);
    expect(h.marks.shown("a", "open")).toBe("done");

    const store = memory();
    for (const raw of ["not json", "[]", JSON.stringify({ a: { dayId: "d1", status: "eaten" } })]) {
      store.data.set(KEY, raw);
      expect(setup(store).marks.kept()).toBe(0);
    }
  });
});

describe("isOfflineError", () => {
  it("takes a request that never reached the server as offline", () => {
    expect(isOfflineError(new TypeError("Failed to fetch"))).toBe(true);
    // What connect-web makes of that same TypeError.
    expect(isOfflineError(ConnectError.from(new TypeError("Failed to fetch")))).toBe(true);
    expect(isOfflineError(new ConnectError("down", Code.Unavailable))).toBe(true);
    expect(isOfflineError(new ConnectError("slow", Code.DeadlineExceeded))).toBe(true);
  });

  it("takes the server's answers as refusals", () => {
    expect(isOfflineError(new ConnectError("no", Code.PermissionDenied))).toBe(false);
    expect(isOfflineError(new ConnectError("gone", Code.NotFound))).toBe(false);
    expect(isOfflineError(new ConnectError("bug", Code.Unknown))).toBe(false);
    expect(isOfflineError(new ConnectError("bug", Code.Internal))).toBe(false);
    expect(isOfflineError(new Error("anything else"))).toBe(false);
  });
});
