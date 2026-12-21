import { describe, expect, it } from "vite-plus/test";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  createMarks,
  FIRST_RETRY_MS,
  isUndelivered,
  LONGEST_RETRY_MS,
  type MarkInput,
  type TickStore,
  type Turns,
} from "./marks";
import type { StopStatus } from "./types";

class Offline extends Error {}

/** One browser's storage, seen from several tabs: a write in one is told to the others. */
const browser = () => {
  const data = new Map<string, string>();
  const tabs: { changed?: (key: string | null) => void }[] = [];
  const tab = (): TickStore => {
    const me: (typeof tabs)[number] = {};
    tabs.push(me);
    const tell = (key: string) => {
      for (const other of tabs) if (other !== me) other.changed?.(key);
    };
    return {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        data.set(k, v);
        tell(k);
      },
      removeItem: (k) => {
        if (data.delete(k)) tell(k);
      },
      keys: () => [...data.keys()],
      watch: (changed) => {
        me.changed = changed;
        return () => {
          me.changed = undefined;
        };
      },
    };
  };
  return { data, tab };
};

/** What is on the device, by the stop at the end of each key. */
const keptOn = (data: Map<string, string>) =>
  Object.fromEntries(
    [...data].map(([key, raw]) => {
      const { dayId, status } = JSON.parse(raw) as { dayId: string; status: string };
      return [key.split(":").at(-1), { dayId, status }];
    }),
  );

const broken: TickStore = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("quota");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
  keys: () => {
    throw new Error("blocked");
  },
  watch: () => () => {},
};

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

interface Call {
  input: MarkInput;
  ok(): Promise<void>;
  fail(err: Error): Promise<void>;
}

/** The clock the setup's ticks are made by. */
const NOW = 1_700_000_000_000;

/** Marks over a MarkStop the test answers by hand. */
const setup = (
  store: TickStore = browser().tab(),
  opts: {
    accountId?: string | null;
    signedInAs?: () => string | null;
    maySend?: () => boolean;
    turns?: Turns;
  } = {},
) => {
  const calls: Call[] = [];
  const saved: [string, StopStatus][] = [];
  const refused: [string, StopStatus][] = [];
  let changes = 0;
  let rereads = 0;
  /** The one timer, run by hand. */
  let timer: { run: () => void; ms: number } | undefined;
  const marks = createMarks({
    tripId: "t1",
    accountId: "u1",
    // A page of its own, unless the test is about two screens of one page.
    turns: new Map(),
    now: () => NOW,
    ...opts,
    store,
    isUndelivered: (err) => err instanceof Offline,
    setTimer: (run, ms) => {
      timer = { run, ms };
      return timer;
    },
    clearTimer: (handle) => {
      if (handle === timer) timer = undefined;
    },
    onSettledElsewhere: () => rereads++,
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
  return {
    marks,
    calls,
    saved,
    refused,
    changes: () => changes,
    rereads: () => rereads,
    /** How long until the next try, or nothing when none is planned. */
    pause: () => timer?.ms,
    /** The pause is over. */
    elapse: async () => {
      const now = timer;
      timer = undefined;
      now?.run();
      await settle();
    },
  };
};

describe("createMarks", () => {
  it("shows a tick at once, sends it, and hands it to the host when saved", async () => {
    const h = setup();
    expect(h.marks.shown("a", "open")).toBe("open");
    h.marks.set("d1", "a", "done");
    expect(h.marks.shown("a", "open")).toBe("done");
    expect(h.changes()).toBe(1);
    expect(h.calls.map((c) => c.input)).toEqual([
      { tripId: "t1", dayId: "d1", stopId: "a", status: "done", markedAt: NOW },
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
    const { data, tab } = browser();
    const h = setup(tab());
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    expect(h.refused).toEqual([]);
    expect(h.marks.shown("a", "open")).toBe("done");
    expect(h.marks.kept()).toBe(1);
    expect(keptOn(data)).toEqual({ a: { dayId: "d1", status: "done" } });
  });

  it("stores a tick as soon as it is set and clears it once the server has answered", async () => {
    const { data, tab } = browser();
    const h = setup(tab());
    h.marks.set("d1", "a", "done");
    h.marks.set("d1", "b", "skipped");
    expect(keptOn(data)).toEqual({
      a: { dayId: "d1", status: "done" },
      b: { dayId: "d1", status: "skipped" },
    });
    // On their way is not the same as waiting for a connection.
    expect(h.marks.kept()).toBe(0);

    await h.calls[0].ok();
    expect(keptOn(data)).toEqual({ b: { dayId: "d1", status: "skipped" } });
    await h.calls[1].fail(new Error("refused"));
    expect(data.size).toBe(0);
  });

  it("sends a tick whose page was closed during a slow request, on opening again", async () => {
    const { data, tab } = browser();
    const closed = setup(tab());
    closed.marks.set("d1", "a", "done");
    // The request never answers: the page is gone.

    const reopened = setup(tab());
    expect(reopened.marks.shown("a", "open")).toBe("done");
    expect(reopened.marks.kept()).toBe(1);
    const flushing = reopened.marks.flush();
    await settle();
    expect(reopened.calls.map((c) => c.input)).toEqual([
      { tripId: "t1", dayId: "d1", stopId: "a", status: "done", markedAt: NOW },
    ]);
    await reopened.calls[0].ok();
    await flushing;
    expect(data.size).toBe(0);
    expect(reopened.marks.kept()).toBe(0);
  });

  it("sends kept ticks later, and forgets them once saved", async () => {
    const { data, tab } = browser();
    const h = setup(tab());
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
    expect(data.size).toBe(0);
  });

  it("lets the last state per stop win while offline", async () => {
    const { data, tab } = browser();
    const h = setup(tab());
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    h.marks.set("d1", "a", "skipped");
    await h.calls[1].fail(new Offline());
    h.marks.set("d1", "a", "open");
    await h.calls[2].fail(new Offline());
    expect(h.marks.kept()).toBe(1);
    expect(keptOn(data)).toEqual({ a: { dayId: "d1", status: "open" } });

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
    const { data, tab } = browser();
    const h = setup(tab());
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    void h.marks.flush();
    await settle();
    await h.calls[1].fail(new Error("not the owner"));
    expect(h.refused).toEqual([["a", "done"]]);
    expect(h.marks.kept()).toBe(0);
    expect(data.size).toBe(0);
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
    const { data, tab } = browser();
    const first = setup(tab());
    first.marks.set("d1", "a", "done");
    await first.calls[0].fail(new Offline());

    const second = setup(tab());
    expect(second.marks.kept()).toBe(1);
    expect(second.marks.shown("a", "open")).toBe("done");
    void second.marks.flush();
    await settle();
    expect(second.calls[0].input).toEqual({
      tripId: "t1",
      dayId: "d1",
      stopId: "a",
      status: "done",
      markedAt: NOW,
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
    // Overtaken: the host is not told of a tick the traveller has taken back.
    expect(h.saved).toEqual([]);
    expect(h.marks.shown("a", "done")).toBe("open");
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].input.status).toBe("open");
    await h.calls[1].ok();
    expect(h.saved).toEqual([["a", "open"]]);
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

    for (const raw of ["not json", "[]", JSON.stringify({ dayId: "d1", status: "eaten" })]) {
      const { data, tab } = browser();
      data.set("loci.liveday.marks.v2:u1:t1:a", raw);
      expect(setup(tab()).marks.kept()).toBe(0);
    }
  });
});

describe("flush and drop", () => {
  it("flush waits for a tick already on its way", async () => {
    const h = setup();
    h.marks.set("d1", "a", "done");
    expect(h.calls).toHaveLength(1);
    let flushed = false;
    const flushing = (async () => {
      await h.marks.flush();
      flushed = true;
    })();
    await settle();
    expect(flushed).toBe(false);
    await h.calls[0].ok();
    await flushing;
    expect(flushed).toBe(true);
    expect(h.saved).toEqual([["a", "done"]]);
  });

  it("drop forgets a kept tick here and on the device, and leaves the others", async () => {
    const { data, tab } = browser();
    const h = setup(tab());
    h.marks.set("d1", "s1", "skipped");
    h.marks.set("d1", "s2", "done");
    await h.calls[0].fail(new Offline());
    await h.calls[1].fail(new Offline());
    expect(h.marks.kept()).toBe(2);
    const before = h.changes();

    h.marks.drop(["s1"]);

    expect(h.marks.kept()).toBe(1);
    expect(keptOn(data)).toEqual({ s2: { dayId: "d1", status: "done" } });
    expect(h.marks.shown("s1", "open")).toBe("open");
    expect(h.marks.shown("s2", "open")).toBe("done");
    expect(h.changes()).toBeGreaterThan(before);
  });
});

describe("two tabs on one trip", () => {
  it("do not overwrite each other's kept ticks", async () => {
    const { data, tab } = browser();
    const one = setup(tab());
    const two = setup(tab());
    one.marks.set("d1", "a", "done");
    await one.calls[0].fail(new Offline());
    two.marks.set("d1", "b", "skipped");
    await two.calls[0].fail(new Offline());
    one.marks.set("d1", "c", "done");
    await one.calls[1].fail(new Offline());
    expect(keptOn(data)).toEqual({
      a: { dayId: "d1", status: "done" },
      b: { dayId: "d1", status: "skipped" },
      c: { dayId: "d1", status: "done" },
    });
    // One answer takes one tick off the device, not the other tab's with it.
    void one.marks.flush();
    await settle();
    await one.calls.find((c) => c.input.stopId === "a" && c !== one.calls[0])!.ok();
    expect(Object.keys(keptOn(data)).sort()).toEqual(["b", "c"]);
  });

  it("show each other's ticks, and the last choice for a stop wins in both", async () => {
    const { data, tab } = browser();
    const one = setup(tab());
    const two = setup(tab());
    one.marks.set("d1", "a", "done");
    await one.calls[0].fail(new Offline());
    expect(two.marks.shown("a", "open")).toBe("done");
    two.marks.set("d1", "a", "skipped");
    await two.calls[0].fail(new Offline());
    expect(one.marks.shown("a", "open")).toBe("skipped");
    expect(keptOn(data)).toEqual({ a: { dayId: "d1", status: "skipped" } });

    void one.marks.flush();
    await settle();
    expect(one.calls.at(-1)?.input.status).toBe("skipped");
  });

  it("a tick another tab has sent is not sent again, and the trip is read again", async () => {
    const { tab } = browser();
    const one = setup(tab());
    const two = setup(tab());
    one.marks.set("d1", "a", "done");
    await one.calls[0].fail(new Offline());
    void two.marks.flush();
    await settle();
    await two.calls[0].ok();

    expect(one.marks.kept()).toBe(0);
    expect(one.saved).toEqual([["a", "done"]]);
    expect(one.rereads()).toBe(1);
    void one.marks.flush();
    await settle();
    expect(one.calls).toHaveLength(1);
  });

  it("an answer for an older choice leaves the other tab's newer one alone", async () => {
    const { data, tab } = browser();
    const one = setup(tab());
    const two = setup(tab());
    one.marks.set("d1", "a", "done");
    two.marks.set("d1", "a", "open");
    await one.calls[0].ok();
    expect(keptOn(data)).toEqual({ a: { dayId: "d1", status: "open" } });
    expect(one.marks.shown("a", "done")).toBe("open");
    // The tab that made it is the one that sends it.
    expect(one.calls).toHaveLength(1);
    await two.calls[0].ok();
    expect(data.size).toBe(0);
  });
});

describe("a newer choice made elsewhere in the app", () => {
  it("replaces a tick held by a screen that was not told", async () => {
    // Overview and the day screen share a tab: no storage event passes between them.
    const { data, tab } = browser();
    const quiet = (): TickStore => ({ ...tab(), watch: () => () => {} });
    const day = setup(quiet());
    day.marks.set("d1", "a", "done");
    await day.calls[0].fail(new Offline());

    const overview = setup(quiet());
    expect(overview.marks.shown("a", "open")).toBe("done");
    overview.marks.set("d1", "a", "skipped");
    await overview.calls[0].ok();
    expect(data.size).toBe(0);

    await day.elapse();
    expect(day.calls).toHaveLength(1);
    expect(day.marks.kept()).toBe(0);
  });
});

/** The day screen and Overview: one device, one line, and no storage events between them. */
const page = () => {
  const { data, tab } = browser();
  const turns: Turns = new Map();
  const open = () => setup({ ...tab(), watch: () => () => {} }, { turns });
  return { data, open };
};

describe("two screens of one page", () => {
  it("a newer choice waits for the answer to the one still on its way", async () => {
    const { data, open } = page();
    const day = open();
    day.marks.set("d1", "a", "done");
    day.marks.close();

    const overview = open();
    void overview.marks.flush();
    await settle();
    expect(overview.calls, "the same tick is not sent twice").toEqual([]);
    overview.marks.set("d1", "a", "open");
    await settle();
    expect(overview.calls).toEqual([]);
    expect(overview.marks.shown("a", "open")).toBe("open");

    await day.calls[0].ok();
    // Nobody is told of the overtaken tick, and the newer one goes out now.
    expect(day.saved).toEqual([]);
    expect(overview.calls.map((c) => c.input.status)).toEqual(["open"]);
    expect(day.calls).toHaveLength(1);
    await overview.calls[0].ok();
    expect(overview.saved).toEqual([["a", "open"]]);
    expect(data.size).toBe(0);
  });

  it("the other screen need not send a tick that landed after all", async () => {
    const { data, open } = page();
    const day = open();
    day.marks.set("d1", "a", "done");
    day.marks.close();
    const overview = open();
    void overview.marks.flush();
    await day.calls[0].ok();
    expect(day.saved).toEqual([["a", "done"]]);
    expect(overview.calls).toEqual([]);
    expect(overview.marks.kept()).toBe(0);
    expect(data.size).toBe(0);
  });

  it("a refusal that reaches a closed screen is heard by the open one", async () => {
    const { data, open } = page();
    const day = open();
    day.marks.set("d1", "a", "done");
    day.marks.close();
    const overview = open();
    void overview.marks.flush();
    await day.calls[0].fail(new Error("refused"));
    expect(day.refused).toEqual([]);
    await overview.calls[0].fail(new Error("refused"));
    expect(overview.refused).toEqual([["a", "done"]]);
    expect(data.size).toBe(0);
  });

  it("other stops do not wait", () => {
    const { open } = page();
    const day = open();
    day.marks.set("d1", "a", "done");
    const overview = open();
    overview.marks.set("d1", "b", "done");
    expect(overview.calls.map((c) => c.input.stopId)).toEqual(["b"]);
  });
});

it("an answer is ignored once another tab's newer tick has been confirmed", async () => {
  const { data, tab } = browser();
  const here = setup(tab());
  const there = setup(tab());
  here.marks.set("d1", "a", "done");
  there.marks.set("d1", "a", "open");
  await there.calls[0].ok();
  expect(data.size).toBe(0);
  const told = here.saved.length;
  await here.calls[0].ok();
  expect(here.saved).toHaveLength(told);
  expect(here.marks.shown("a", "open")).toBe("open");
});

describe("accounts", () => {
  it("another account neither sees nor sends kept ticks", async () => {
    const { tab } = browser();
    const ana = setup(tab(), { accountId: "ana" });
    ana.marks.set("d1", "a", "done");
    await ana.calls[0].fail(new Offline());

    const rui = setup(tab(), { accountId: "rui" });
    expect(rui.marks.shown("a", "open")).toBe("open");
    expect(rui.marks.kept()).toBe(0);
    await rui.marks.flush();
    expect(rui.calls).toEqual([]);

    const anaAgain = setup(tab(), { accountId: "ana" });
    expect(anaAgain.marks.shown("a", "open")).toBe("done");
  });

  it("does not read the old list, which had no account", () => {
    const { data, tab } = browser();
    data.set("loci.liveday.marks.v1:t1", JSON.stringify({ a: { dayId: "d1", status: "done" } }));
    const h = setup(tab());
    expect(h.marks.shown("a", "open")).toBe("open");
    expect(h.marks.kept()).toBe(0);
  });

  it("keeps a tick back while someone else is signed in, and sends it when its owner is back", async () => {
    const { data, tab } = browser();
    let signedInAs: string | null = "u1";
    const h = setup(tab(), { signedInAs: () => signedInAs });
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());

    signedInAs = "rui";
    await h.elapse();
    await h.marks.flush();
    h.marks.set("d1", "b", "done");
    await settle();
    expect(h.calls).toHaveLength(1);
    expect(Object.keys(keptOn(data))).toEqual(["a", "b"]);

    signedInAs = "u1";
    await h.elapse();
    expect(h.calls.slice(1).map((c) => c.input.stopId)).toEqual(["a", "b"]);
  });

  it("keeps nothing on the device without an account", async () => {
    const { data, tab } = browser();
    const h = setup(tab(), { accountId: null });
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    expect(data.size).toBe(0);
    // It is still shown and still tried.
    expect(h.marks.shown("a", "open")).toBe("done");
    await h.elapse();
    expect(h.calls).toHaveLength(2);
  });
});

describe("trying again while the screen is open", () => {
  it("tries by itself, with pauses that grow, until the server is back", async () => {
    const h = setup();
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    const pauses: (number | undefined)[] = [];
    for (let i = 1; i <= 9; i++) {
      pauses.push(h.pause());
      await h.elapse();
      await h.calls[i].fail(new Offline());
    }
    expect(pauses.slice(0, 4)).toEqual([1, 2, 4, 8].map((n) => n * FIRST_RETRY_MS));
    expect(pauses.at(-1)).toBe(LONGEST_RETRY_MS);

    await h.elapse();
    await h.calls[10].ok();
    expect(h.saved).toEqual([["a", "done"]]);
    expect(h.marks.kept()).toBe(0);
    expect(h.pause()).toBeUndefined();
  });

  it("starts again from the short pause when the connection is back", async () => {
    const h = setup();
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    await h.elapse();
    await h.calls[1].fail(new Offline());
    expect(h.pause()).toBe(2 * FIRST_RETRY_MS);
    void h.marks.flush();
    await settle();
    await h.calls[2].fail(new Offline());
    expect(h.pause()).toBe(FIRST_RETRY_MS);
  });

  it("sends nothing while there is no point in trying", async () => {
    let online = false;
    const h = setup(undefined, { maySend: () => online });
    h.marks.set("d1", "a", "done");
    await h.calls[0].fail(new Offline());
    await h.elapse();
    expect(h.calls).toHaveLength(1);
    online = true;
    await h.elapse();
    expect(h.calls).toHaveLength(2);
  });

  it("stops when the screen closes, and what was on its way still lands", async () => {
    const { data, tab } = browser();
    const h = setup(tab());
    h.marks.set("d1", "a", "done");
    h.marks.set("d1", "b", "done");
    await h.calls[0].fail(new Offline());
    h.marks.close();
    expect(h.pause()).toBeUndefined();
    await h.calls[1].fail(new Offline());
    expect(h.pause()).toBeUndefined();
    expect(Object.keys(keptOn(data))).toEqual(["a", "b"]);
  });
});

describe("isUndelivered", () => {
  it("takes a request that never reached the server as offline", () => {
    expect(isUndelivered(new TypeError("Failed to fetch"))).toBe(true);
    // What connect-web makes of that same TypeError.
    expect(isUndelivered(ConnectError.from(new TypeError("Failed to fetch")))).toBe(true);
    expect(isUndelivered(new ConnectError("down", Code.Unavailable))).toBe(true);
    expect(isUndelivered(new ConnectError("slow", Code.DeadlineExceeded))).toBe(true);
  });

  it("takes an ended session as no answer about the tick", () => {
    expect(isUndelivered(new ConnectError("token expired", Code.Unauthenticated))).toBe(true);
  });

  it("takes the server's answers as refusals", () => {
    expect(isUndelivered(new ConnectError("no", Code.PermissionDenied))).toBe(false);
    expect(isUndelivered(new ConnectError("gone", Code.NotFound))).toBe(false);
    expect(isUndelivered(new ConnectError("bug", Code.Unknown))).toBe(false);
    expect(isUndelivered(new ConnectError("bug", Code.Internal))).toBe(false);
    expect(isUndelivered(new Error("anything else"))).toBe(false);
  });
});

const deps = (store: TickStore) => ({
  tripId: "t1",
  accountId: "u1",
  turns: new Map() as Turns,
  store,
  setTimer: () => undefined,
  clearTimer: () => {},
  isUndelivered: (err: unknown) => err instanceof Offline,
});
const sink = () => {
  const sent: MarkInput[] = [];
  return { sent, mark: async (i: MarkInput) => void sent.push(i) };
};

describe("the time of a tick", () => {
  const key = "loci.liveday.marks.v2:u1:t1:a";
  it("a tick is sent with the time it was made", async () => {
    const { sent, mark } = sink();
    const m = createMarks({ ...deps(browser().tab()), now: () => 1_700_000_000_000, mark });
    m.set("d1", "a", "done");
    await m.flush();
    expect(sent).toEqual([
      { tripId: "t1", dayId: "d1", stopId: "a", status: "done", markedAt: 1_700_000_000_000 },
    ]);
  });

  it("a kept tick keeps its time on the device and sends it after a reload, not the time of the retry", async () => {
    const { data, tab } = browser();
    let clock = 1_700_000_000_000;
    const first = createMarks({
      ...deps(tab()),
      now: () => clock,
      maySend: () => false,
      mark: async () => {
        throw new Offline("offline");
      },
    });
    first.set("d1", "a", "done");
    await first.flush();
    first.close();
    expect(JSON.parse(data.get(key)!)).toMatchObject({
      dayId: "d1",
      status: "done",
      at: 1_700_000_000_000,
    });
    clock += 3 * 86_400_000;
    const { sent, mark } = sink();
    const second = createMarks({ ...deps(tab()), now: () => clock, mark });
    await second.flush();
    expect(sent).toEqual([
      { tripId: "t1", dayId: "d1", stopId: "a", status: "done", markedAt: 1_700_000_000_000 },
    ]);
  });

  it("an entry stored before this change still sends, with no time", async () => {
    const { data, tab } = browser();
    data.set(key, JSON.stringify({ dayId: "d1", status: "done", id: "old.1" }));
    const { sent, mark } = sink();
    const m = createMarks({ ...deps(tab()), mark });
    expect(m.shown("a", "open")).toBe("done");
    await m.flush();
    expect(sent).toEqual([{ tripId: "t1", dayId: "d1", stopId: "a", status: "done" }]);
    expect("markedAt" in sent[0]).toBe(false);
    expect(data.has(key)).toBe(false);
  });

  it("a time that is not a number is dropped, and the tick is kept", async () => {
    for (const at of ["yesterday", null, Number.NaN, {}]) {
      const { data, tab } = browser();
      data.set(key, JSON.stringify({ dayId: "d1", status: "done", id: "x", at }));
      const { sent, mark } = sink();
      const m = createMarks({ ...deps(tab()), mark });
      await m.flush();
      expect(sent).toEqual([{ tripId: "t1", dayId: "d1", stopId: "a", status: "done" }]);
      m.close();
    }
  });

  it("a newer choice carries its own time, not the older one's", async () => {
    let clock = 1_000;
    const { sent, mark } = sink();
    const m = createMarks({
      ...deps(browser().tab()),
      now: () => clock,
      maySend: () => false,
      mark,
    });
    m.set("d1", "a", "done");
    clock = 5_000;
    m.set("d1", "a", "skipped");
    await m.flush();
    expect(sent.at(-1)).toMatchObject({ status: "skipped", markedAt: 5_000 });
  });

  it("another tab's tick is read with its time", async () => {
    const { data, tab } = browser();
    const { sent, mark } = sink();
    const m = createMarks({ ...deps(tab()), mark });
    data.set(key, JSON.stringify({ dayId: "d1", status: "done", id: "other.1", at: 42_000 }));
    // The other tab's write is told to this one's watcher by its own store.
    tab().setItem(key, JSON.stringify({ dayId: "d1", status: "done", id: "other.1", at: 42_000 }));
    await m.flush();
    expect(sent.at(-1)).toMatchObject({ markedAt: 42_000 });
  });
});
