// @vitest-environment happy-dom
import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Trip } from "@/lib/api/trips";
import type { Fix } from "@/lib/liveday/arrival";
import { DirectionsError, type DirectionsLeg } from "@/lib/liveday/directions";
import { mapboxLimit } from "@/lib/liveday/leg-cache";
import { saveStartPrefs, type LocationState } from "@/lib/liveday/origin";
import type { Coord, TravelMode } from "@/lib/liveday/types";
import { createLiveDay, type LiveDayController } from "./controller";
import type { LiveDayApi } from "./types";

const stop = (id: string, latitude: number, longitude: number, orderIndex: number) => ({
  id,
  name: id,
  poiId: "",
  notes: "",
  orderIndex,
  latitude,
  longitude,
});

const makeTrip = (): Trip =>
  ({
    id: "t1",
    userId: "u1",
    cityName: "Lisbon",
    title: "Lisbon",
    version: 1n,
    flights: [],
    stays: [],
    days: [
      {
        id: "d1",
        dayNumber: 1,
        stops: [stop("a", 38.72, -9.14, 0), stop("b", 38.73, -9.14, 1), stop("c", 38.74, -9.14, 2)],
      },
    ],
  }) as unknown as Trip;

/** Metres north (and east) of where the drive begins, as a position. */
const START = { latitude: 38.6, longitude: -9.14 };
const north = (meters: number, east = 0): Coord => ({
  latitude: START.latitude + meters / 111_320,
  longitude: START.longitude + east / 87_000,
});

interface Asked {
  mode: TravelMode;
  points: number;
  at: number;
}

let dispose: (() => void) | undefined;
let asked: Asked[];
/** What the next directions requests answer with instead of legs. */
let failWith: DirectionsError | undefined;
/** The one mode Mapbox turns away with a 429. */
let failMode: TravelMode | undefined;

const setup = (apiOverride: Partial<LiveDayApi> = {}) => {
  const [trip, setTrip] = createSignal(makeTrip());
  const [state, setState] = createSignal<LocationState>({
    status: "granted",
    position: START,
  });
  const [fix, setFix] = createSignal<Fix | null>(null);
  let ctl!: LiveDayController;
  dispose = createRoot((d) => {
    ctl = createLiveDay({
      trip,
      dayId: () => "d1",
      access: () => "owner",
      accountId: () => "u1",
      signedInAs: () => "u1",
      api: () => apiOverride as LiveDayApi,
      location: { state, fix, watch: () => () => {} },
      online: () => true,
      fetchLegs: async (points, mode) => {
        asked.push({ mode, points: points.length, at: Date.now() });
        if (failWith) throw failWith;
        if (mode === failMode) throw new DirectionsError("rate_limited", "slow", { status: 429 });
        return points.slice(1).map((to, i): DirectionsLeg => ({
          meters: 1000,
          seconds: 600,
          line: {
            type: "LineString",
            coordinates: [
              [points[i].longitude, points[i].latitude],
              [to.longitude, to.latitude],
            ],
          },
        }));
      },
      surface: () => "desktop",
      onTrip: setTrip,
      track: () => {},
    });
    // The screen reads these; a memo nobody reads would never run.
    ctl.legs();
    ctl.totals();
    return d;
  });
  const read = () => {
    flush();
    ctl.legs();
    ctl.totals();
  };
  return {
    ctl,
    /** A new fix from the device, then time for whatever it set off. */
    moveTo: async (at: Coord) => {
      setFix({ ...at, accuracy: 8 });
      setState({ status: "granted", position: at });
      read();
      await vi.advanceTimersByTimeAsync(0);
      read();
    },
    wait: async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      read();
      await vi.advanceTimersByTimeAsync(0);
      read();
    },
  };
};

/** Lets the first route and the other modes' totals arrive. */
const settleFirstLook = async (s: ReturnType<typeof setup>) => {
  await s.wait(0);
  await s.wait(0);
  await s.wait(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T09:00:00Z"));
  localStorage.clear();
  // The route begins where the traveller is.
  saveStartPrefs("t1", "d1", { choice: { kind: "my_location" } });
  asked = [];
  failWith = undefined;
  failMode = undefined;
  mapboxLimit.until = 0;
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
});

describe("Mapbox requests while the traveller moves", () => {
  it("asks once per mode on opening: the day's route, then the two other totals", async () => {
    const s = setup();
    await settleFirstLook(s);
    expect(asked.map((a) => a.mode)).toEqual(["walk", "bike", "car"]);
    expect(s.ctl.totals().bike).toBeDefined();
    expect(s.ctl.totals().car).toBeDefined();
  });

  it("an hour's drive asks for the first leg only, in the selected mode, at most every 30 s", async () => {
    const s = setup();
    await settleFirstLook(s);
    const opening = asked.length;

    // 50 km/h for an hour, a fix every 3 s: 75 m is passed every 5.4 s.
    // Up and down a 10 km stretch, so the traveller stays within reach of the
    // day, drifting east so no place is passed twice (its leg would be cached).
    const SPEED = 50_000 / 3600;
    const ROAD = 10_000;
    for (let second = 3; second <= 3600; second += 3) {
      const driven = (second * SPEED) % (2 * ROAD);
      await s.wait(3000);
      await s.moveTo(north(driven <= ROAD ? driven : 2 * ROAD - driven, second));
    }
    const moving = asked.slice(opening);

    // Stated in the report: requests per hour of driving.
    expect(moving.length).toBeLessThanOrEqual(120);
    expect(moving.length).toBeGreaterThanOrEqual(115);
    // Only the selected mode, and only the leg from the traveller to the next stop.
    expect(new Set(moving.map((a) => a.mode))).toEqual(new Set(["walk"]));
    expect(new Set(moving.map((a) => a.points))).toEqual(new Set([2]));
    // Never two within 30 s.
    const gaps = moving.slice(1).map((a, i) => a.at - moving[i].at);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(30_000);
    // The other modes still show a total: moving did not blank them.
    expect(s.ctl.totals().bike).toBeDefined();
    expect(s.ctl.totals().car).toBeDefined();
  }, 60_000);

  it("works the first leg out again once the 30 s have passed, though no new fix came", async () => {
    const s = setup();
    await settleFirstLook(s);
    await s.wait(31_000);
    await s.moveTo(north(100));
    const afterFirstMove = asked.length;
    // 10 s later the traveller is 200 m on, and then stands still.
    await s.wait(10_000);
    await s.moveTo(north(300));
    expect(asked.length).toBe(afterFirstMove);
    await s.wait(21_000);
    expect(asked.length).toBe(afterFirstMove + 1);
    expect(asked.at(-1)).toMatchObject({ mode: "walk", points: 2 });
  });

  it("keeps to 30 s when the start was somewhere else for a moment", async () => {
    const s = setup();
    await settleFirstLook(s);
    await s.wait(31_000);
    await s.moveTo(north(100));
    s.ctl.setChoice({ kind: "stop", stopId: "a" });
    await settleFirstLook(s);
    asked = [];
    // 10 s later and 200 m on, "my location" again: from where it last was.
    await s.wait(10_000);
    await s.moveTo(north(300));
    s.ctl.setChoice({ kind: "my_location" });
    await settleFirstLook(s);
    expect(asked.filter((a) => a.mode === "walk")).toEqual([]);
    await s.wait(21_000);
    expect(asked.filter((a) => a.mode === "walk")).toHaveLength(1);
  });

  it("does not ask again for a move of less than 75 m, however long it takes", async () => {
    const s = setup();
    await settleFirstLook(s);
    const before = asked.length;
    for (let i = 1; i <= 10; i++) {
      await s.wait(60_000);
      await s.moveTo(north(i * 5));
    }
    expect(asked.length).toBe(before);
  });

  it("asks for a mode's first leg when that mode is picked, and for nothing else", async () => {
    const s = setup();
    await settleFirstLook(s);
    await s.wait(31_000);
    await s.moveTo(north(100));
    asked = [];

    // Picking a mode asks for that mode only.
    s.ctl.setMode("car");
    await settleFirstLook(s);
    expect(new Set(asked.map((a) => a.mode))).toEqual(new Set(["car"]));
  });

  it("after a 429 waits as long as Mapbox asks, then asks again by itself", async () => {
    failWith = new DirectionsError("rate_limited", "slow down", {
      status: 429,
      retryAfterSeconds: 90,
    });
    const s = setup();
    await settleFirstLook(s);
    const limited = asked.length;
    expect(limited).toBeGreaterThanOrEqual(1);
    failWith = undefined;

    // Moving during the wait asks for nothing.
    await s.wait(40_000);
    await s.moveTo(north(500));
    await s.wait(45_000);
    await s.moveTo(north(1000));
    expect(asked.length).toBe(limited);

    // 90 s after the 429 the route is asked for again, with nobody touching anything.
    await s.wait(6_000);
    await settleFirstLook(s);
    expect(asked.length).toBeGreaterThan(limited);
    expect(s.ctl.legs().every((l) => !l.estimate)).toBe(true);
  });

  it("after a 429 asks again only for what was turned away, and keeps the totals shown", async () => {
    const s = setup();
    await settleFirstLook(s);
    const before = s.ctl.totals();
    expect(before.bike).toBeDefined();
    await s.wait(31_000);
    failWith = new DirectionsError("rate_limited", "slow down", { status: 429 });
    await s.moveTo(north(500));
    failWith = undefined;
    asked = [];
    await s.wait(61_000);
    await settleFirstLook(s);
    // The moved first leg, in the mode on screen; bike and car had their answer.
    expect(asked.map((a) => [a.mode, a.points])).toEqual([["walk", 2]]);
    expect(s.ctl.totals().bike).toEqual(before.bike);
    expect(s.ctl.totals().car).toEqual(before.car);
  });

  it("after a 429 on another mode's total, asks for that total again when the wait is over", async () => {
    failMode = "bike";
    const s = setup();
    await settleFirstLook(s);
    expect(s.ctl.totals().bike?.estimate).toBe(true);
    failMode = undefined;
    await s.wait(61_000);
    await settleFirstLook(s);
    expect(s.ctl.totals().bike?.estimate).toBe(false);
    expect(s.ctl.totals().car?.estimate).toBe(false);
  });

  it("goes on waiting out a 429 when the screen is closed and opened again", async () => {
    failWith = new DirectionsError("rate_limited", "slow down", { status: 429 });
    const first = setup();
    await settleFirstLook(first);
    failWith = undefined;
    dispose?.();
    asked = [];
    const again = setup();
    await settleFirstLook(again);
    await again.wait(50_000);
    expect(asked).toEqual([]);
    await again.wait(11_000);
    await settleFirstLook(again);
    expect(asked.length).toBeGreaterThan(0);
    expect(again.ctl.legs().every((l) => !l.estimate)).toBe(true);
  });

  it("waits at least 60 s after a 429 that names a shorter wait, or none", async () => {
    failWith = new DirectionsError("rate_limited", "slow down", {
      status: 429,
      retryAfterSeconds: 5,
    });
    const s = setup();
    await settleFirstLook(s);
    const limited = asked.length;
    failWith = undefined;
    await s.wait(55_000);
    expect(asked.length).toBe(limited);
    await s.wait(6_000);
    await settleFirstLook(s);
    expect(asked.length).toBeGreaterThan(limited);
  });
});

const apiWith = (calls: string[], failMarks = 1): Partial<LiveDayApi> => {
  let marksSeen = 0;
  return {
    reorderStops: async (input) => {
      await Promise.resolve();
      calls.push("reorder:end");
      return { ...makeTrip(), version: input.baseVersion + 1n };
    },
    markStop: async (input) => {
      marksSeen += 1;
      calls.push(`mark:${input.stopId}:${marksSeen}`);
      if (marksSeen <= failMarks) throw new TypeError("Failed to fetch");
      return {};
    },
  };
};

describe("the fix's flush and drop", () => {
  it("flushForFix sends the waiting order, then the kept ticks", async () => {
    const calls: string[] = [];
    const s = setup(apiWith(calls));
    await settleFirstLook(s);
    s.ctl.mark("a", "done");
    flush();
    await s.wait(0);
    // The tick failed once and is kept; an order is waiting for its pause.
    expect(s.ctl.keptTicks()).toBe(1);
    expect(s.ctl.reorder(0, 1, "keyboard")).toBe(true);
    flush();
    calls.length = 0;

    await s.ctl.flushForFix();

    expect(calls).toEqual(["reorder:end", "mark:a:2"]);
    expect(s.ctl.keptTicks()).toBe(0);
  });

  it("dropTicks replaces a kept tick on a changed stop; other kept ticks stay queued", async () => {
    const calls: string[] = [];
    const s = setup(apiWith(calls, 5));
    await settleFirstLook(s);
    s.ctl.mark("a", "done");
    s.ctl.mark("b", "skipped");
    flush();
    await s.wait(0);
    expect(s.ctl.keptTicks()).toBe(2);

    s.ctl.dropTicks(["a"]);
    flush();

    expect(s.ctl.keptTicks()).toBe(1);
  });
});
