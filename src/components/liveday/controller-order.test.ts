// @vitest-environment happy-dom
import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Trip } from "@/lib/api/trips";
import type { LockInput, ReorderInput } from "@/lib/liveday/reorder-queue";
import type { OrderAnswer, OrderRequest } from "@/lib/liveday/stop-order";
import { createLiveDay, type LiveDayController } from "./controller";
import type { LiveDayApi } from "./types";

const stop = (id: string, latitude: number, orderIndex: number, extra = {}) => ({
  id,
  name: id.toUpperCase(),
  poiId: "",
  notes: "",
  orderIndex,
  latitude,
  longitude: -9.14,
  ...extra,
});

const makeTrip = (version = 1, extra: Record<string, object> = {}): Trip =>
  ({
    id: "t1",
    userId: "u1",
    cityName: "Lisbon",
    title: "Lisbon",
    version: BigInt(version),
    flights: [],
    stays: [],
    days: [
      {
        id: "d1",
        dayNumber: 1,
        stops: [
          stop("a", 38.72, 0, extra.a),
          stop("b", 38.73, 1, extra.b),
          stop("c", 38.74, 2, extra.c),
        ],
      },
    ],
  }) as unknown as Trip;

let dispose: (() => void) | undefined;

const setup = (opts: { orderTools?: boolean; answer?: () => Promise<OrderAnswer> } = {}) => {
  const [trip, setTrip] = createSignal(makeTrip());
  const [tools, setTools] = createSignal(opts.orderTools ?? true);
  const locks: LockInput[] = [];
  const reorders: ReorderInput[] = [];
  const asked: OrderRequest[] = [];
  const events: [string, unknown][] = [];
  let onReorder: (() => void) | undefined;
  const api: LiveDayApi = {
    reorderStops: async (input) => {
      onReorder?.();
      reorders.push(input);
      return makeTrip(Number(input.baseVersion) + 1);
    },
    moveStop: async () => makeTrip(),
    fetchTrip: async () => trip(),
    markStop: async () => ({}),
    isConflict: () => false,
    setStopLocked: async (input) => {
      locks.push(input);
      return makeTrip(Number(input.baseVersion) + 1, {
        [input.stopId]: { locked: input.locked },
      });
    },
    suggestStopOrder: async (request) => {
      asked.push(request);
      return (
        opts.answer ??
        (async () => ({ orderedIds: ["c", "a", "b"], beforeMeters: 3000, afterMeters: 1600 }))
      )();
    },
  };
  let ctl!: LiveDayController;
  dispose = createRoot((d) => {
    ctl = createLiveDay({
      trip,
      dayId: () => "d1",
      access: () => "owner",
      accountId: () => "u1",
      signedInAs: () => "u1",
      api: () => api,
      // Granted near the stops: the route starts at "my location", so all three may move.
      location: {
        state: () => ({ status: "granted", position: { latitude: 38.715, longitude: -9.14 } }),
        fix: () => null,
        watch: () => () => {},
      },
      online: () => true,
      orderTools: tools,
      fetchLegs: async () => [],
      surface: () => "desktop",
      onTrip: setTrip,
      track: (event, props) => events.push([event, props]),
    });
    return d;
  });
  return {
    ctl,
    setTrip,
    setTools,
    locks,
    reorders,
    asked,
    events,
    onReorder: (run: () => void) => (onReorder = run),
  };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
  localStorage.clear();
});

const ids = (ctl: LiveDayController) => ctl.stops().map((s) => s.id);

describe("locking a stop", () => {
  it("is offered only when the server has it", () => {
    const h = setup({ orderTools: false });
    flush();
    expect(h.ctl.canLock()).toBe(false);
    expect(h.ctl.canSuggestOrder()).toBe(false);
    h.setTools(true);
    flush();
    expect(h.ctl.canLock()).toBe(true);
  });

  it("shows at once and is saved after the pause, on the trip's version", async () => {
    const h = setup();
    h.ctl.setLocked("b", true);
    flush();
    expect(h.ctl.stops().find((s) => s.id === "b")?.locked).toBe(true);
    expect(h.locks).toEqual([]);
    await vi.advanceTimersByTimeAsync(700);
    flush();
    expect(h.locks).toEqual([{ tripId: "t1", stopId: "b", locked: true, baseVersion: 1n }]);
    // The server's answer now says so on its own.
    expect(h.ctl.stops().find((s) => s.id === "b")?.locked).toBe(true);
    expect(h.events).toContainEqual([
      "itinerary_stop_edited",
      { action: "lock", surface: "live_day" },
    ]);
  });
});

describe("Best order", () => {
  it("shows the saving first and moves nothing until it is taken", async () => {
    const h = setup();
    flush();
    expect(h.ctl.canSuggestOrder()).toBe(true);
    await h.ctl.suggestOrder();
    flush();
    expect(h.asked[0].points.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(h.ctl.suggestion()).toMatchObject({ order: ["c", "a", "b"], savedMeters: 1400 });
    expect(ids(h.ctl)).toEqual(["a", "b", "c"]);

    h.ctl.acceptSuggestion();
    flush();
    expect(ids(h.ctl)).toEqual(["c", "a", "b"]);
    expect(h.ctl.suggestion()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(700);
    expect(h.reorders).toEqual([
      { tripId: "t1", dayId: "d1", orderedStopIds: ["c", "a", "b"], baseVersion: 1n },
    ]);
  });

  it("says so when the order is already about as short as it gets", async () => {
    const h = setup({
      answer: async () => ({ orderedIds: ["a", "b", "c"], beforeMeters: 900, afterMeters: 900 }),
    });
    await h.ctl.suggestOrder();
    flush();
    expect(h.ctl.suggestion()).toBeUndefined();
    expect(h.ctl.notice()?.kind).toBe("order_same");
  });

  it("says so when the server could not answer", async () => {
    const h = setup({ answer: async () => Promise.reject(new Error("offline")) });
    await h.ctl.suggestOrder();
    flush();
    expect(h.ctl.notice()?.kind).toBe("order_failed");
    expect(h.ctl.asking()).toBe(false);
  });

  it("is dropped once the day asks something else", async () => {
    const h = setup();
    await h.ctl.suggestOrder();
    flush();
    expect(h.ctl.suggestion()).toBeDefined();
    // Another device ticked C off: the answer was about a different day.
    h.setTrip(makeTrip(2, { c: { mark: "done" } }));
    flush();
    expect(h.ctl.suggestion()).toBeUndefined();
  });

  it("keeps the traveller's order on Keep mine", async () => {
    const h = setup();
    await h.ctl.suggestOrder();
    flush();
    h.ctl.dismissSuggestion();
    flush();
    expect(h.ctl.suggestion()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(700);
    expect(h.reorders).toEqual([]);
  });
});

/**
 * `/itinerary` marks its view busy, a signal write, as it sends a change.
 * Solid 2.0.5 refuses that write when the send starts in `onCleanup`.
 */
const leaving = () => {
  const h = setup();
  const [busy, setBusy] = createSignal(false);
  h.onReorder(() => setBusy(true));
  flush();
  expect(h.ctl.reorder(0, 1, "drag")).toBe(true);
  flush();
  expect(h.reorders).toEqual([]);
  return { ...h, busy };
};

describe("leaving with a drop still waiting", () => {
  it("saves it at once when the screen goes away", async () => {
    const h = leaving();
    dispose?.();
    dispose = undefined;
    await vi.advanceTimersByTimeAsync(0);
    flush();
    expect(h.reorders).toHaveLength(1);
    expect(h.reorders[0]).toMatchObject({ tripId: "t1", baseVersion: 1n });
    expect(h.busy()).toBe(true);
  });

  it("saves it at once, for its own trip, when another trip opens", async () => {
    const h = leaving();
    h.setTrip({ ...makeTrip(), id: "t2" });
    flush();
    await vi.advanceTimersByTimeAsync(0);
    flush();
    expect(h.reorders).toHaveLength(1);
    expect(h.reorders[0]).toMatchObject({ tripId: "t1", baseVersion: 1n });
    expect(h.busy()).toBe(true);
  });

  it("does not send early when the same trip only comes back newer", async () => {
    const h = leaving();
    h.setTrip(makeTrip(2));
    flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.reorders).toEqual([]);
  });
});
