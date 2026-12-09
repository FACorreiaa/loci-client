import { describe, expect, it } from "vite-plus/test";
import { routeOf } from "./day-model";
import {
  deviceStore,
  loadStartPrefs,
  resolveStart,
  saveStartPrefs,
  type KeyValueStore,
  type LocationState,
} from "./origin";
import type { Coord, LiveDay, LiveStop } from "./types";

const at = (latitude: number, longitude: number): Coord => ({ latitude, longitude });

const stop = (id: string, over: Partial<LiveStop> = {}): LiveStop => ({
  id,
  name: id.toUpperCase(),
  status: "open",
  locked: false,
  doubtful: false,
  ...over,
});

const LISBON = at(38.72, -9.14);
const HOTEL = { name: "Inn", position: at(38.71, -9.15) };

const day = (over: Partial<LiveDay> = {}): LiveDay => ({
  tripId: "t1",
  dayId: "d1",
  stops: [
    stop("a", { position: at(38.711, -9.13) }),
    stop("b", { position: at(38.713, -9.135) }),
    stop("c", { position: at(38.715, -9.14) }),
  ],
  ...over,
});

const here = (position: Coord): LocationState => ({ status: "granted", position });
const NEAR = here(LISBON);
const FAR = here(at(41.15, -8.61)); // Porto, about 275 km away

describe("resolveStart: the default", () => {
  it("is my location when it is within 30 km of the nearest stop", () => {
    expect(resolveStart(day({ hotel: HOTEL }), NEAR)).toEqual({
      kind: "my_location",
      position: LISBON,
      chosen: false,
    });
  });

  it("measures to the nearest stop, not the first", () => {
    const spread = day({
      stops: [stop("a", { position: at(41.15, -8.61) }), stop("b", { position: at(38.72, -9.14) })],
    });
    expect(resolveStart(spread, NEAR)?.kind).toBe("my_location");
  });

  it("is the hotel when I am far away, denied or still being located", () => {
    for (const location of [
      FAR,
      { status: "denied" },
      { status: "locating" },
      { status: "unavailable" },
    ] satisfies LocationState[]) {
      const start = resolveStart(day({ hotel: HOTEL }), location);
      expect(start).toMatchObject({ kind: "hotel", position: HOTEL.position, chosen: false });
      // Nobody picked anything, so there is nothing to explain.
      expect(start?.fallback).toBeUndefined();
    }
  });

  it("is the first stop of the route when there is no hotel", () => {
    const d = day({
      stops: [
        stop("a", { position: at(38.711, -9.13), status: "done" }),
        stop("x"),
        stop("b", { position: at(38.713, -9.135) }),
        stop("c", { position: at(38.715, -9.14) }),
      ],
    });
    const start = resolveStart(d, { status: "denied" });
    expect(start).toMatchObject({ kind: "stop", stopId: "b", chosen: false });
    // The route begins at that stop and does not come back to it.
    expect(routeOf(d, start).map((p) => p.stopId)).toEqual(["b", "c"]);
  });

  it("is nothing when every stop is done and there is no hotel or fix", () => {
    const d = day({ stops: [stop("a", { position: at(38.711, -9.13), status: "done" })] });
    expect(resolveStart(d, { status: "denied" })).toBeUndefined();
    // With a fix the start still shows; the route is that one point.
    const start = resolveStart(d, NEAR);
    expect(start?.kind).toBe("my_location");
    expect(routeOf(d, start)).toHaveLength(1);
  });
});

describe("resolveStart: a choice", () => {
  it("wins over the default", () => {
    const d = day({ hotel: HOTEL });
    expect(resolveStart(d, NEAR, { kind: "hotel" })).toMatchObject({ kind: "hotel", chosen: true });
    expect(resolveStart(d, NEAR, { kind: "map_point", position: at(38.7, -9.1) })).toEqual({
      kind: "map_point",
      position: at(38.7, -9.1),
      chosen: true,
    });
    expect(
      resolveStart(d, NEAR, { kind: "place", name: "Rossio", position: at(38.714, -9.139) }),
    ).toMatchObject({ kind: "place", name: "Rossio", chosen: true });
  });

  it("can be a stop of the day, which the route then does not visit twice", () => {
    const d = day();
    const start = resolveStart(d, NEAR, { kind: "stop", stopId: "b" });
    expect(start).toMatchObject({ kind: "stop", stopId: "b", chosen: true });
    expect(routeOf(d, start).map((p) => p.stopId)).toEqual(["b", "a", "c"]);
  });

  it("can be a stop that is already done", () => {
    const d = day({
      stops: [stop("a", { position: at(38.711, -9.13), status: "done" }), ...day().stops.slice(1)],
    });
    const start = resolveStart(d, NEAR, { kind: "stop", stopId: "a" });
    expect(routeOf(d, start).map((p) => p.stopId)).toEqual(["a", "b", "c"]);
  });

  it("falls back to the default when the stop is gone", () => {
    const start = resolveStart(day(), NEAR, { kind: "stop", stopId: "removed" });
    expect(start).toMatchObject({ kind: "my_location", chosen: false, fallback: "not_found" });
  });

  it("falls back when the hotel has no position", () => {
    expect(resolveStart(day(), { status: "denied" }, { kind: "hotel" })).toMatchObject({
      kind: "stop",
      stopId: "a",
      fallback: "not_found",
    });
  });

  it("says why an explicit my location is not used", () => {
    const d = day({ hotel: HOTEL });
    const why = (location: LocationState) => resolveStart(d, location, { kind: "my_location" });
    expect(why(NEAR)).toMatchObject({ kind: "my_location", chosen: true });
    expect(why(FAR)).toMatchObject({ kind: "hotel", chosen: false, fallback: "far_away" });
    expect(why({ status: "denied" })).toMatchObject({ kind: "hotel", fallback: "denied" });
    expect(why({ status: "locating" })).toMatchObject({ kind: "hotel", fallback: "locating" });
    expect(why({ status: "unavailable" })).toMatchObject({
      kind: "hotel",
      fallback: "unavailable",
    });
  });
});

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

describe("start prefs", () => {
  it("remembers the choice and the mode per trip day", () => {
    const store = memory();
    saveStartPrefs("t1", "d1", { choice: { kind: "stop", stopId: "b" }, mode: "bike" }, store);
    saveStartPrefs("t1", "d2", { mode: "car" }, store);
    expect(loadStartPrefs("t1", "d1", store)).toEqual({
      choice: { kind: "stop", stopId: "b" },
      mode: "bike",
    });
    expect(loadStartPrefs("t1", "d2", store)).toEqual({ choice: undefined, mode: "car" });
    expect(loadStartPrefs("t2", "d1", store)).toEqual({});
  });

  it("forgets a day when there is nothing to remember", () => {
    const store = memory();
    saveStartPrefs("t1", "d1", { mode: "car" }, store);
    saveStartPrefs("t1", "d1", {}, store);
    expect(store.data.size).toBe(0);
  });

  it("ignores what it cannot read", () => {
    const store = memory();
    const key = "loci.liveday.start.v1:t1:d1";
    for (const raw of [
      "not json",
      "null",
      "[]",
      JSON.stringify({ choice: { kind: "teleport" }, mode: "boat" }),
      JSON.stringify({ choice: { kind: "stop" } }),
      JSON.stringify({ choice: { kind: "map_point", position: { latitude: 0, longitude: 0 } } }),
    ]) {
      store.data.set(key, raw);
      const prefs = loadStartPrefs("t1", "d1", store);
      expect(prefs.choice).toBeUndefined();
      expect(prefs.mode).toBeUndefined();
    }
  });

  it("is safe when storage throws or is missing", () => {
    expect(loadStartPrefs("t1", "d1", broken)).toEqual({});
    expect(() => saveStartPrefs("t1", "d1", { mode: "walk" }, broken)).not.toThrow();
    expect(() => saveStartPrefs("t1", "d1", {}, broken)).not.toThrow();
    // Node has no localStorage: the default store is simply absent.
    expect(() => deviceStore()).not.toThrow();
    expect(loadStartPrefs("t1", "d1")).toEqual({});
  });
});
