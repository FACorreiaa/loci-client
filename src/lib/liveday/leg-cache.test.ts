import { describe, expect, it, vi } from "vite-plus/test";
import {
  DirectionsError,
  directionsFetcher,
  isAborted,
  type DirectionsFetch,
  type DirectionsLeg,
} from "./directions";
import {
  nextAnchor,
  createLegCache,
  drawLegs,
  estimateLeg,
  loadOtherRoutes,
  sumLegs,
  type FetchLegs,
} from "./leg-cache";
import type { Coord, TravelMode } from "./types";

const pt = (i: number): Coord => ({ latitude: 38 + i / 100, longitude: -9 + i / 100 });
const [S, A, B, C, D, E] = [0, 1, 2, 3, 4, 5].map(pt);

const leg = (from: Coord, to: Coord): DirectionsLeg => ({
  meters: 1000,
  seconds: 600,
  line: {
    type: "LineString",
    coordinates: [
      [from.longitude, from.latitude],
      [to.longitude, to.latitude],
    ],
  },
});

const answerAll: FetchLegs = async (points) => points.slice(1).map((to, i) => leg(points[i], to));

const refuse =
  (kind: "no_route" | "rate_limited" | "http"): FetchLegs =>
  async () => {
    throw new DirectionsError(kind, kind);
  };

/** A fetcher whose answers are released by hand. */
const held = () => {
  const calls: { points: Coord[]; signal: AbortSignal; release: () => void }[] = [];
  const fetchLegs: FetchLegs = (points, _mode, signal) =>
    new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DirectionsError("aborted", "aborted")));
      calls.push({ points, signal, release: () => resolve(answerAll(points, _mode, signal)) });
    });
  return { calls, fetchLegs };
};

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("createLegCache", () => {
  it("covers a fresh day in one request and an unchanged day in none", async () => {
    const fetchLegs = vi.fn(answerAll);
    const cache = createLegCache(fetchLegs);
    const legs = await cache.route([S, A, B, C], "walk");
    expect(legs).toHaveLength(3);
    expect(legs.every((l) => !l.estimate)).toBe(true);
    expect(legs[1]).toMatchObject({ from: A, to: B, mode: "walk", meters: 1000 });
    expect(fetchLegs).toHaveBeenCalledTimes(1);
    expect(fetchLegs.mock.calls[0][0]).toEqual([S, A, B, C]);

    await cache.route([S, A, B, C], "walk");
    expect(fetchLegs).toHaveBeenCalledTimes(1);
  });

  it("keeps modes apart", async () => {
    const fetchLegs = vi.fn(answerAll);
    const cache = createLegCache(fetchLegs);
    await cache.route([S, A], "walk");
    await cache.route([S, A], "bike");
    expect(fetchLegs).toHaveBeenCalledTimes(2);
    expect(cache.peek(S, A, "walk")).toBeDefined();
    expect(cache.peek(S, A, "car")).toBeUndefined();
  });

  it("treats points that agree to 5 decimals as the same", async () => {
    const fetchLegs = vi.fn(answerAll);
    const cache = createLegCache(fetchLegs);
    await cache.route([S, A], "walk");
    await cache.route([S, { latitude: A.latitude + 0.000001, longitude: A.longitude }], "walk");
    expect(fetchLegs).toHaveBeenCalledTimes(1);
  });

  it("asks only for the first leg when the start moves", async () => {
    const fetchLegs = vi.fn(answerAll);
    const cache = createLegCache(fetchLegs);
    await cache.route([S, A, B, C], "walk");
    const moved = { latitude: S.latitude + 0.001, longitude: S.longitude };
    await cache.route([moved, A, B, C], "walk");
    expect(fetchLegs).toHaveBeenCalledTimes(2);
    expect(fetchLegs.mock.calls[1][0]).toEqual([moved, A]);
  });

  it("fetches the legs a reorder changed in one request, and no others", async () => {
    const fetchLegs = vi.fn(answerAll);
    const cache = createLegCache(fetchLegs);
    await cache.route([S, A, B, C, D, E], "walk");
    // B and C swap: S-A and D-E are untouched, A-C, C-B and B-D are new.
    await cache.route([S, A, C, B, D, E], "walk");
    expect(fetchLegs).toHaveBeenCalledTimes(2);
    expect(fetchLegs.mock.calls[1][0]).toEqual([A, C, B, D]);
  });

  it("strings changed legs that are apart into the same request", async () => {
    const fetchLegs = vi.fn(answerAll);
    const cache = createLegCache(fetchLegs);
    await cache.route([A, B, C, D], "walk");
    // A new start and a new end: the first and last legs are missing, the middle is known.
    await cache.route([S, B, C, E], "walk");
    expect(fetchLegs).toHaveBeenCalledTimes(2);
    expect(fetchLegs.mock.calls[1][0]).toEqual([S, B, C, E]);

    const again = vi.fn(answerAll);
    const other = createLegCache(again);
    await other.route([S, A, B, C, D, E], "walk");
    const [S2, E2] = [pt(10), pt(11)];
    await other.route([S2, A, B, C, D, E2], "walk");
    // The stretch between the two changed legs rides along and is kept too.
    expect(again.mock.calls[1][0]).toEqual([S2, A, D, E2]);
    expect(other.peek(A, D, "walk")).toBeDefined();
  });

  it("makes no request when nothing is left to visit", async () => {
    const fetchLegs = vi.fn(answerAll);
    const cache = createLegCache(fetchLegs);
    expect(await cache.route([S], "walk")).toEqual([]);
    expect(await cache.route([], "walk")).toEqual([]);
    expect(fetchLegs).not.toHaveBeenCalled();
  });

  it("shares one fetch between callers who want the same leg", async () => {
    const { calls, fetchLegs } = held();
    const cache = createLegCache(fetchLegs);
    const first = cache.route([S, A, B], "walk");
    const second = cache.route([S, A, B], "walk");
    await tick();
    expect(calls).toHaveLength(1);
    calls[0].release();
    expect((await first).map((l) => l.estimate)).toEqual([false, false]);
    expect((await second).map((l) => l.estimate)).toEqual([false, false]);
  });

  it("asks only for what is not already on its way", async () => {
    const { calls, fetchLegs } = held();
    const cache = createLegCache(fetchLegs);
    const first = cache.route([S, A, B], "walk");
    const second = cache.route([S, A, B, C], "walk");
    await tick();
    expect(calls.map((c) => c.points)).toEqual([
      [S, A, B],
      [B, C],
    ]);
    calls.forEach((c) => c.release());
    expect(await first).toHaveLength(2);
    expect((await second).every((l) => !l.estimate)).toBe(true);
  });

  it("falls back to estimates when the request fails, and asks again next time", async () => {
    const fetchLegs = vi.fn(refuse("http"));
    const cache = createLegCache(fetchLegs);
    const legs = await cache.route([S, A, B], "walk");
    expect(legs.map((l) => l.estimate)).toEqual([true, true]);
    expect(legs[0].failure).toBe("http");
    expect(cache.peek(S, A, "walk")).toBeUndefined();
    await cache.route([S, A, B], "walk");
    expect(fetchLegs).toHaveBeenCalledTimes(2);
  });

  it("asks once for a single leg that has no route", async () => {
    const fetchLegs = vi.fn(refuse("no_route"));
    const cache = createLegCache(fetchLegs);
    expect((await cache.route([S, A], "car"))[0]).toMatchObject({
      estimate: true,
      failure: "no_route",
    });
    await cache.route([S, A], "car");
    expect(fetchLegs).toHaveBeenCalledTimes(1);
    expect(cache.peek(S, A, "car")).toBeUndefined();
  });

  it("keeps the legs it knows when only the new ones fail", async () => {
    let fail = false;
    const cache = createLegCache(async (points, mode, signal) => {
      if (fail) throw new DirectionsError("rate_limited", "429");
      return answerAll(points, mode, signal);
    });
    await cache.route([S, A, B], "walk");
    fail = true;
    const legs = await cache.route([S, A, B, C], "walk");
    expect(legs.map((l) => l.estimate)).toEqual([false, false, true]);
    expect(legs[2].failure).toBe("rate_limited");
  });

  it("rejects an aborted caller without estimates and cancels a fetch nobody wants", async () => {
    const { calls, fetchLegs } = held();
    const cache = createLegCache(fetchLegs);
    const mine = new AbortController();
    const pending = cache.route([S, A], "walk", mine.signal).catch((e: unknown) => e);
    await tick();
    mine.abort();
    expect(isAborted(await pending)).toBe(true);
    expect(calls[0].signal.aborted).toBe(true);
    await tick();
    expect(cache.peek(S, A, "walk")).toBeUndefined();

    const already = new AbortController();
    already.abort();
    expect(
      isAborted(await cache.route([S, A], "walk", already.signal).catch((e: unknown) => e)),
    ).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("gives a caller who asks right after an abort a fetch of their own", async () => {
    const { calls, fetchLegs } = held();
    const cache = createLegCache(fetchLegs);
    const old = new AbortController();
    const dropped = cache.route([S, A, B], "walk", old.signal).catch((e: unknown) => e);
    await tick();
    // What a screen does after a drop: cancel the old route, ask for the new, in one go.
    old.abort();
    const wanted = cache.route([S, A, B], "walk");
    await tick();
    expect(isAborted(await dropped)).toBe(true);
    expect(calls).toHaveLength(2);
    calls[1].release();
    expect((await wanted).map((l) => l.estimate)).toEqual([false, false]);
  });

  it("isolates the one leg Mapbox has no route for, and does not ask for it again", async () => {
    const asked: Coord[][] = [];
    const cache = createLegCache(async (points, mode, signal) => {
      asked.push(points);
      // No way between B and C, whatever else is in the request.
      if (points.some((p, i) => p === B && points[i + 1] === C)) {
        throw new DirectionsError("no_route", "NoRoute");
      }
      return answerAll(points, mode, signal);
    });
    const legs = await cache.route([S, A, B, C, D, E], "walk");
    expect(legs.map((l) => l.estimate)).toEqual([false, false, true, false, false]);
    expect(legs[2].failure).toBe("no_route");
    // The day at once, then each of its five legs alone.
    expect(asked).toHaveLength(6);

    const again = await cache.route([S, A, B, C, D, E], "walk");
    expect(again.map((l) => l.estimate)).toEqual([false, false, true, false, false]);
    expect(asked).toHaveLength(6);
  });

  it("does not let one caller's abort kill a fetch another shares", async () => {
    const { calls, fetchLegs } = held();
    const cache = createLegCache(fetchLegs);
    const leaving = new AbortController();
    const gone = cache.route([S, A], "walk", leaving.signal).catch((e: unknown) => e);
    const staying = cache.route([S, A], "walk");
    await tick();
    leaving.abort();
    expect(isAborted(await gone)).toBe(true);
    expect(calls[0].signal.aborted).toBe(false);
    calls[0].release();
    expect((await staying)[0].estimate).toBe(false);
  });

  it("forgets everything on clear", async () => {
    const fetchLegs = vi.fn(answerAll);
    const cache = createLegCache(fetchLegs);
    await cache.route([S, A], "walk");
    cache.clear();
    await cache.route([S, A], "walk");
    expect(fetchLegs).toHaveBeenCalledTimes(2);
  });
});

describe("with Mapbox behind it", () => {
  it("asks Mapbox once for a day and estimates when there is no token", async () => {
    const urls: string[] = [];
    const mapbox: DirectionsFetch = async (url) => {
      urls.push(url);
      const legs = url.split("?")[0].split(";").slice(1);
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          code: "Ok",
          routes: [{ legs: legs.map(() => ({ distance: 250, duration: 200, steps: [] })) }],
        }),
      };
    };
    const cache = createLegCache(directionsFetcher(mapbox, () => "pk.test"));
    const legs = await cache.route([S, A, B], "bike");
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("/mapbox/cycling/");
    expect(legs.map((l) => [l.meters, l.estimate])).toEqual([
      [250, false],
      [250, false],
    ]);

    const tokenless = createLegCache(directionsFetcher(mapbox, () => undefined));
    const guessed = await tokenless.route([S, A], "walk");
    expect(guessed[0]).toMatchObject({ estimate: true, failure: "no_token" });
    expect(urls).toHaveLength(1);
  });
});

describe("estimateLeg", () => {
  it("is the straight line times 1.3 at the mode's speed, drawn longitude first", () => {
    const from = { latitude: 38.7, longitude: -9.14 };
    const to = { latitude: 38.709, longitude: -9.14 };
    const walk = estimateLeg(from, to, "walk");
    // 0.009 degrees of latitude is about 1000.8 m.
    expect(walk.meters).toBeCloseTo(1000.8 * 1.3, 0);
    expect(walk.seconds).toBeCloseTo(walk.meters / 1.3, 5);
    expect(estimateLeg(from, to, "bike").seconds).toBeCloseTo(walk.meters / 4.2, 5);
    expect(estimateLeg(from, to, "car").seconds).toBeCloseTo(walk.meters / 7, 5);
    expect(walk.estimate).toBe(true);
    expect(walk.line.coordinates).toEqual([
      [-9.14, 38.7],
      [-9.14, 38.709],
    ]);
  });
});

describe("totals", () => {
  it("adds legs up and says when any of them is a guess", async () => {
    const cache = createLegCache(answerAll);
    const legs = await cache.route([S, A, B], "walk");
    expect(sumLegs(legs)).toEqual({ meters: 2000, seconds: 1200, estimate: false });
    expect(sumLegs([...legs, estimateLeg(B, C, "walk")]).estimate).toBe(true);
    expect(sumLegs([])).toEqual({ meters: 0, seconds: 0, estimate: false });
  });

  it("loads the other modes one at a time", async () => {
    const { calls, fetchLegs } = held();
    const cache = createLegCache(fetchLegs);
    const got: TravelMode[] = [];
    const loading = loadOtherRoutes(cache, [S, A], ["bike", "car"], (mode) => got.push(mode));
    await tick();
    expect(calls).toHaveLength(1);
    calls[0].release();
    await tick();
    expect(got).toEqual(["bike"]);
    expect(calls).toHaveLength(2);
    calls[1].release();
    await loading;
    expect(got).toEqual(["bike", "car"]);
  });

  it("stops quietly when aborted", async () => {
    const { fetchLegs } = held();
    const cache = createLegCache(fetchLegs);
    const stop = new AbortController();
    const got: TravelMode[] = [];
    const loading = loadOtherRoutes(
      cache,
      [S, A],
      ["walk", "bike"],
      (mode) => got.push(mode),
      stop.signal,
    );
    await tick();
    stop.abort();
    await loading;
    expect(got).toEqual([]);
  });
});

describe("nextAnchor", () => {
  const at = { latitude: 38.7, longitude: -9.14 };
  const near = { latitude: 38.7005, longitude: -9.14 }; // about 56 m
  const far = { latitude: 38.7008, longitude: -9.14 }; // about 89 m

  it("starts where the first fix is", () => {
    expect(nextAnchor(undefined, at, 1000)).toEqual({ anchor: { at, since: 1000 } });
  });

  it("stays put until the traveller has moved 75 m, however long that takes", () => {
    const last = { at, since: 0 };
    expect(nextAnchor(last, near, 10 * 60_000)).toEqual({ anchor: last });
  });

  it("moves after 75 m once 30 s have passed since the last time", () => {
    const last = { at, since: 0 };
    expect(nextAnchor(last, far, 30_000)).toEqual({ anchor: { at: far, since: 30_000 } });
  });

  it("stays put within the 30 s and says when to look again", () => {
    const last = { at, since: 0 };
    expect(nextAnchor(last, far, 12_000)).toEqual({ anchor: last, retryInMs: 18_000 });
  });
});

/** Turned away with a 429 the first time, answered after that. */
const limited = (retryAfterSeconds?: number): FetchLegs => {
  let first = true;
  return vi.fn(async (points, mode, signal) => {
    if (first) {
      first = false;
      throw new DirectionsError("rate_limited", "slow down", { status: 429, retryAfterSeconds });
    }
    return answerAll(points, mode, signal);
  });
};

describe("Mapbox's rate limit", () => {
  it("asks nothing for as long as the 429 said, in any mode", async () => {
    let now = 0;
    const until: number[] = [];
    const fetchLegs = limited(90);
    const cache = createLegCache(fetchLegs, { now: () => now, onLimited: (ms) => until.push(ms) });
    expect((await cache.route([S, A], "walk"))[0]).toMatchObject({
      estimate: true,
      failure: "rate_limited",
    });
    expect(until).toEqual([90_000]);

    now = 89_000;
    expect((await cache.route([S, A], "walk"))[0].failure).toBe("rate_limited");
    expect((await cache.route([S, A], "car"))[0].failure).toBe("rate_limited");
    expect(fetchLegs).toHaveBeenCalledTimes(1);

    now = 90_000;
    expect((await cache.route([S, A], "walk"))[0].estimate).toBe(false);
    expect(fetchLegs).toHaveBeenCalledTimes(2);
  });

  it("waits a minute when the 429 names less, or nothing", async () => {
    for (const asked of [undefined, 5]) {
      let now = 0;
      const until: number[] = [];
      const fetchLegs = limited(asked);
      const cache = createLegCache(fetchLegs, {
        now: () => now,
        onLimited: (ms) => until.push(ms),
      });
      await cache.route([S, A], "walk");
      expect(until).toEqual([60_000]);
      now = 59_000;
      await cache.route([S, A], "walk");
      expect(fetchLegs).toHaveBeenCalledTimes(1);
    }
  });
});

describe("drawLegs", () => {
  it("dashes estimates and legs to a doubtful stop, and labels the doubtful ones", async () => {
    const cache = createLegCache(answerAll);
    const route = [
      { position: S, doubtful: false },
      { position: A, stopId: "a", doubtful: true },
      { position: B, stopId: "b", doubtful: false },
    ];
    const legs = await cache.route(
      route.map((p) => p.position),
      "walk",
    );
    const drawn = drawLegs(route, legs);
    expect(drawn.map((l) => l.toStopId)).toEqual(["a", "b"]);
    expect(drawn.map((l) => l.dashed)).toEqual([true, false]);
    expect(drawn[0].label).toBe("Couldn't check position");
    expect(drawn[1].label).toBeUndefined();
    expect(drawLegs(route, [estimateLeg(S, A, "walk")])[0].dashed).toBe(true);
  });
});
