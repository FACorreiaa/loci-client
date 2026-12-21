// @vitest-environment happy-dom
import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Trip } from "@/lib/api/trips";
import type { DirectionsLeg } from "@/lib/liveday/directions";
import type { MarkInput } from "@/lib/liveday/marks";
import { loadStartPrefs } from "@/lib/liveday/origin";
import type { OrderAnswer, OrderRequest } from "@/lib/liveday/stop-order";
import { withStopMark } from "@/lib/trips/live-day-host";
import { createLiveDay, ORDER_WAIT_MS, type LiveDayController } from "./controller";
import type { LiveDayApi } from "./types";

const stop = (
  id: string,
  orderIndex: number,
  mark: string | undefined,
  lat?: number,
  lon?: number,
) => ({
  id,
  poiId: "",
  orderIndex,
  name: id.toUpperCase(),
  notes: "",
  mark,
  latitude: lat,
  longitude: lon,
});

/** Task 3's trip: Lisbon (days 1 and 3) and Porto (day 2), each with an open and a skipped stop. */
const twoCities = (): Trip =>
  ({
    id: "t1",
    userId: "u1",
    title: "Portugal",
    cityName: "Lisbon",
    version: 3n,
    flights: [],
    stays: [],
    days: [
      {
        id: "d1",
        dayNumber: 1,
        stops: [
          stop("a", 0, undefined, 38.72, -9.14),
          stop("b", 1, "done", 38.73, -9.15),
          stop("c", 2, "skipped", 38.71, -9.13),
        ],
      },
      {
        id: "d2",
        dayNumber: 2,
        cityName: "Porto",
        stops: [stop("d", 0, undefined, 41.15, -8.61), stop("e", 1, "skipped")],
      },
      { id: "d3", dayNumber: 3, stops: [stop("f", 0, undefined, 38.7, -9.2)] },
    ],
  }) as unknown as Trip;

let dispose: (() => void) | undefined;

const setup = (
  opts: {
    leftovers?: { city?: string };
    online?: boolean;
    trip?: Trip;
    /** What the host has heard about the order tools (`useStopOrderSupport`). */
    probe?: "new" | "old" | "unknown";
  },
  api: Partial<LiveDayApi> = {},
) => {
  const [trip, setTrip] = createSignal(opts.trip ?? twoCities());
  const [left, setLeft] = createSignal<{ city?: string } | undefined>(opts.leftovers);
  const [probe, setProbe] = createSignal(opts.probe ?? "new");
  const onLeftCity = vi.fn();
  let ctl!: LiveDayController;
  dispose = createRoot((d) => {
    ctl = createLiveDay({
      trip,
      dayId: () => "d1",
      access: () => "owner",
      accountId: () => "u1",
      signedInAs: () => "u1",
      api: () => api as LiveDayApi,
      location: { state: () => ({ status: "denied" }), fix: () => null, watch: () => () => {} },
      online: () => opts.online ?? true,
      fetchLegs: async (points) =>
        points.slice(1).map((to, i): DirectionsLeg => ({
          meters: 1000,
          seconds: 600,
          line: {
            type: "LineString",
            coordinates: [
              [points[i].longitude, points[i].latitude],
              [to.longitude, to.latitude],
            ],
          },
        })),
      surface: () => "desktop",
      orderTools: () => probe() === "new",
      orderToolsKnown: () => probe() !== "unknown",
      leftovers: left,
      onLeftCity,
      onTrip: setTrip,
      track: () => {},
    });
    return d;
  });
  return {
    ctl,
    setTrip: (f: (t: Trip) => Trip) => setTrip((t) => f(t)),
    setLeft,
    setProbe,
    onLeftCity,
  };
};

const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
  flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
});

it("opens on the city's open and skipped stops, with skipped shown open", async () => {
  const { ctl } = setup({ leftovers: {} });
  await settle();
  expect(ctl.day()?.dayId).toBe("left:lisbon");
  expect(ctl.stops().map((s) => [s.id, s.status, s.comeBack === true])).toEqual([
    ["a", "open", false],
    ["c", "open", true],
    ["f", "open", false],
  ]);
  expect(ctl.left()).toMatchObject({
    cityKey: "lisbon",
    cityName: "Lisbon",
    cities: [
      { key: "lisbon", count: 3 },
      { key: "porto", count: 2 },
    ],
  });
});

it("tells the host the city it chose", async () => {
  const { onLeftCity } = setup({ leftovers: {} });
  await settle();
  expect(onLeftCity).toHaveBeenCalledWith("lisbon");
});

it("never reorders, adds or locks", async () => {
  const { ctl } = setup(
    { leftovers: {} },
    {
      addStop: vi.fn(),
      setStopLocked: vi.fn(),
      suggestStopOrder: async () => ({
        orderedIds: ["a", "c", "f"],
        beforeMeters: 1,
        afterMeters: 1,
      }),
    },
  );
  await settle();
  expect(ctl.canReorder()).toBe(false);
  expect(ctl.canAdd()).toBe(false);
  expect(ctl.canLock()).toBe(false);
  expect(ctl.reorder(0, 1, "keyboard")).toBe(false);
});

it("orders from the server once, with nothing fixed", async () => {
  const asked: OrderRequest[] = [];
  const { ctl } = setup(
    { leftovers: {} },
    {
      suggestStopOrder: async (r) => (
        asked.push(r),
        { orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 }
      ),
    },
  );
  await settle();
  expect(asked).toHaveLength(1);
  expect(asked[0].points.every((p) => !p.fixed)).toBe(true);
  expect(ctl.stops().map((s) => s.id)).toEqual(["f", "a", "c"]);
});

it("offline opens in trip order and asks nothing", async () => {
  const suggestStopOrder = vi.fn();
  const { ctl } = setup({ leftovers: {}, online: false }, { suggestStopOrder });
  await settle();
  expect(suggestStopOrder).not.toHaveBeenCalled();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});

it("an order call that fails opens in trip order", async () => {
  const { ctl } = setup(
    { leftovers: {} },
    {
      suggestStopOrder: async () => {
        throw new Error("down");
      },
    },
  );
  await settle();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});

it("waits 3 s at most; a later answer does not reshuffle", async () => {
  let answer!: (a: OrderAnswer) => void;
  const { ctl } = setup(
    { leftovers: {} },
    { suggestStopOrder: () => new Promise((r) => (answer = r)) },
  );
  await settle();
  expect(ctl.ordering()).toBe(true);
  expect(ctl.day()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(ORDER_WAIT_MS);
  expect(ctl.ordering()).toBe(false);
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
  answer({ orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 });
  await settle();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});

it("a refetch while the order is on its way neither asks again nor cancels the wait", async () => {
  let answer!: (a: OrderAnswer) => void;
  const suggestStopOrder = vi.fn(() => new Promise<OrderAnswer>((r) => (answer = r)));
  const { ctl, setTrip } = setup({ leftovers: {} }, { suggestStopOrder });
  await settle();
  setTrip((t) => ({ ...t, version: 4n }));
  await settle();
  expect(suggestStopOrder).toHaveBeenCalledTimes(1);
  answer({ orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 });
  await settle();
  expect(ctl.ordering()).toBe(false);
  expect(ctl.stops().map((s) => s.id)).toEqual(["f", "a", "c"]);
});

const answered: OrderAnswer = { orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 };

it("waits for word on the order tools, and orders once it is yes", async () => {
  const suggestStopOrder = vi.fn(async () => answered);
  const { ctl, setProbe } = setup({ leftovers: {}, probe: "unknown" }, { suggestStopOrder });
  await settle();
  expect(ctl.ordering()).toBe(true);
  expect(suggestStopOrder).not.toHaveBeenCalled();
  setProbe("new");
  await settle();
  expect(suggestStopOrder).toHaveBeenCalledTimes(1);
  expect(ctl.ordering()).toBe(false);
  expect(ctl.stops().map((s) => s.id)).toEqual(["f", "a", "c"]);
});

it("a server without the order tools opens in trip order and asks nothing", async () => {
  const suggestStopOrder = vi.fn(async () => answered);
  const { ctl, setProbe } = setup({ leftovers: {}, probe: "unknown" }, { suggestStopOrder });
  await settle();
  setProbe("old");
  await settle();
  expect(suggestStopOrder).not.toHaveBeenCalled();
  expect(ctl.ordering()).toBe(false);
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});

it("no word on the order tools within 3 s: trip order, and nothing reshuffles later", async () => {
  const suggestStopOrder = vi.fn(async () => answered);
  const { ctl, setProbe } = setup({ leftovers: {}, probe: "unknown" }, { suggestStopOrder });
  await settle();
  await vi.advanceTimersByTimeAsync(ORDER_WAIT_MS);
  expect(ctl.ordering()).toBe(false);
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
  setProbe("new");
  await settle();
  expect(suggestStopOrder).not.toHaveBeenCalled();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});

it("word that comes late leaves the order only what is left of the 3 s", async () => {
  let answer!: (a: OrderAnswer) => void;
  const { ctl, setProbe } = setup(
    { leftovers: {}, probe: "unknown" },
    { suggestStopOrder: () => new Promise((r) => (answer = r)) },
  );
  await settle();
  await vi.advanceTimersByTimeAsync(2000);
  setProbe("new");
  await settle();
  expect(ctl.ordering()).toBe(true);
  await vi.advanceTimersByTimeAsync(ORDER_WAIT_MS - 2000);
  expect(ctl.ordering()).toBe(false);
  answer(answered);
  await settle();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});

it("offline does not wait for word on the order tools", async () => {
  const { ctl } = setup({ leftovers: {}, online: false, probe: "unknown" });
  await settle();
  expect(ctl.ordering()).toBe(false);
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
});

it("Done sends the tick with the stop's real day, and the stop stays, folded", async () => {
  const sent: MarkInput[] = [];
  const { ctl, setTrip } = setup({ leftovers: {} }, { markStop: async (i) => void sent.push(i) });
  await settle();
  ctl.mark("f", "done");
  await settle();
  expect(sent).toEqual([
    { tripId: "t1", dayId: "d3", stopId: "f", status: "done", markedAt: expect.any(Number) },
  ]);
  setTrip((t) => withStopMark(t, "f", "done")); // the refetch after the tick
  await settle();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "c", "f"]);
  expect(ctl.foldedStops().map((s) => s.id)).toEqual(["f"]);
});

it("a stop that leaves the trip drops out of the walk", async () => {
  const { ctl, setTrip } = setup({ leftovers: {} });
  await settle();
  setTrip((t) => ({
    ...t,
    days: t.days.map((d) => ({ ...d, stops: d.stops.filter((s) => s.id !== "c") })),
  }));
  await settle();
  expect(ctl.stops().map((s) => s.id)).toEqual(["a", "f"]);
});

it("Not now on a come-back stop sends nothing and folds the row", async () => {
  const markStop = vi.fn(async () => {});
  const { ctl } = setup({ leftovers: {} }, { markStop });
  await settle();
  ctl.mark("c", "skipped");
  await settle();
  expect(markStop).not.toHaveBeenCalled();
  expect(ctl.foldedStops().map((s) => s.id)).toEqual(["c"]);
  ctl.mark("c", "open"); // bring it back: still nothing sent
  await settle();
  expect(markStop).not.toHaveBeenCalled();
  expect(ctl.openStops().map((s) => s.id)).toContain("c");
});

it("Not now on an open stop is an ordinary skip", async () => {
  const sent: MarkInput[] = [];
  const { ctl } = setup({ leftovers: {} }, { markStop: async (i) => void sent.push(i) });
  await settle();
  ctl.mark("a", "skipped");
  await settle();
  expect(sent).toEqual([
    { tripId: "t1", dayId: "d1", stopId: "a", status: "skipped", markedAt: expect.any(Number) },
  ]);
});

it("Done on a come-back stop sends done", async () => {
  const sent: MarkInput[] = [];
  const { ctl } = setup({ leftovers: {} }, { markStop: async (i) => void sent.push(i) });
  await settle();
  ctl.mark("c", "done");
  await settle();
  expect(sent).toEqual([
    { tripId: "t1", dayId: "d1", stopId: "c", status: "done", markedAt: expect.any(Number) },
  ]);
});

it("Not now on a come-back stop brought back on the server sends the skip and folds", async () => {
  const sent: MarkInput[] = [];
  const { ctl, setTrip } = setup({ leftovers: {} }, { markStop: async (i) => void sent.push(i) });
  await settle();
  ctl.mark("c", "done");
  await settle();
  setTrip((t) => withStopMark(t, "c", "done"));
  await settle();
  ctl.mark("c", "open"); // Bring back: the server now has it open
  await settle();
  setTrip((t) => withStopMark(t, "c", "open"));
  await settle();
  ctl.mark("c", "skipped");
  await settle();
  setTrip((t) => withStopMark(t, "c", "skipped"));
  await settle();
  expect(sent.map((i) => i.status)).toEqual(["done", "open", "skipped"]);
  expect(ctl.foldedStops().map((s) => s.id)).toEqual(["c"]);
});

it("remembers the start under the left: id, not a day's", async () => {
  const { ctl } = setup({ leftovers: {} });
  await settle();
  ctl.setChoice({ kind: "my_location" });
  expect(loadStartPrefs("t1", "left:lisbon").choice).toEqual({ kind: "my_location" });
  expect(loadStartPrefs("t1", "d1").choice).toBeUndefined();
});

it("another city is a new walk", async () => {
  const { ctl, setLeft } = setup({ leftovers: {} });
  await settle();
  setLeft({ city: "porto" });
  await settle();
  expect(ctl.day()?.dayId).toBe("left:porto");
  expect(ctl.stops().map((s) => s.id)).toEqual(["d", "e"]);
});

it("ends the city: all seen, and what is left elsewhere", async () => {
  const { ctl, setTrip } = setup({ leftovers: { city: "porto" } });
  await settle();
  setTrip((t) => withStopMark(withStopMark(t, "d", "done"), "e", "done"));
  await settle();
  expect(ctl.left()?.end).toEqual({
    title: "All seen in Porto",
    next: { key: "lisbon", name: "Lisbon", count: 3 },
  });
});

it("no end while the order is on its way", async () => {
  const { ctl } = setup(
    { leftovers: {} },
    { suggestStopOrder: () => new Promise<OrderAnswer>(() => {}) },
  );
  await settle();
  expect(ctl.ordering()).toBe(true);
  expect(ctl.left()?.end).toBeUndefined();
});

it("a trip with nothing left has no city and no stops", async () => {
  const none = ["a", "c", "d", "e", "f"].reduce(
    (trip, id) => withStopMark(trip, id, "done"),
    twoCities(),
  );
  const { ctl, onLeftCity } = setup({ leftovers: {}, trip: none });
  await settle();
  expect(ctl.left()?.cityKey).toBeUndefined();
  expect(ctl.left()?.end).toBeUndefined();
  expect(ctl.stops()).toEqual([]);
  expect(onLeftCity).not.toHaveBeenCalled();
});

it("without leftovers the controller is the day it always was", async () => {
  const { ctl } = setup({});
  await settle();
  expect(ctl.left()).toBeUndefined();
  expect(ctl.day()?.dayId).toBe("d1");
});
