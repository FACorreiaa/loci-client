import { describe, expect, it, vi } from "vite-plus/test";
import {
  DirectionsError,
  directionsUrl,
  fetchDirections,
  splitPoints,
  type DirectionsFetch,
  type DirectionsResponse,
} from "./directions";
import type { Coord } from "./types";

const pt = (i: number): Coord => ({ latitude: 38 + i / 100, longitude: -9 + i / 100 });
const pts = (n: number) => Array.from({ length: n }, (_, i) => pt(i));

const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name] ?? null },
    json: async () => body,
  }) satisfies DirectionsResponse;

/** The coordinates a request URL asks for, as [lon, lat] pairs. */
const coordsIn = (url: string) =>
  url
    .split("/mapbox/")[1]
    .split("?")[0]
    .split("/")[1]
    .split(";")
    .map((p) => p.split(",").map(Number));

/** A Mapbox that routes every leg in two steps through its midpoint. */
const mapbox: DirectionsFetch = async (url) => {
  const c = coordsIn(url);
  return answer({
    code: "Ok",
    routes: [
      {
        legs: c.slice(1).map((to, i) => {
          const from = c[i];
          const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
          return {
            distance: 100 + i,
            duration: 60 + i,
            steps: [
              { geometry: { type: "LineString", coordinates: [from, mid] } },
              { geometry: { type: "LineString", coordinates: [mid, to] } },
              { geometry: { type: "LineString", coordinates: [to, to] } },
            ],
          };
        }),
      },
    ],
  });
};

/** A Mapbox that always gives the same answer. */
const answering =
  (body: unknown, status = 200, headers: Record<string, string> = {}): DirectionsFetch =>
  async () =>
    answer(body, status, headers);

const failing: DirectionsFetch = async () => {
  throw new TypeError("Failed to fetch");
};

/** Never answers; rejects the way fetch does when its signal aborts. */
const hanging: DirectionsFetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  });

const kindOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    if (err instanceof DirectionsError) return err.kind;
    throw err;
  }
  return "resolved";
};

describe("splitPoints", () => {
  it("keeps 25 points in one request", () => {
    expect(splitPoints(pts(25)).map((r) => r.length)).toEqual([25]);
  });

  it("shares the boundary point and never leaves a single point over", () => {
    const [a, b] = splitPoints(pts(26));
    expect([a.length, b.length]).toEqual([25, 2]);
    expect(b[0]).toBe(a[24]);
    expect(splitPoints(pts(49)).map((r) => r.length)).toEqual([25, 25]);
    expect(splitPoints(pts(50)).map((r) => r.length)).toEqual([25, 25, 2]);
  });

  it("has nothing to ask for fewer than two points", () => {
    expect(splitPoints(pts(1))).toEqual([]);
    expect(splitPoints([])).toEqual([]);
  });
});

describe("directionsUrl", () => {
  it("names the profile and sends longitude first, rounded to 5 decimals", () => {
    const url = directionsUrl(
      [
        { latitude: 38.123456789, longitude: -9.987654321 },
        { latitude: 38.2, longitude: -9.1 },
      ],
      "bike",
      "pk.test",
    );
    expect(url).toContain("/directions/v5/mapbox/cycling/-9.98765,38.12346;-9.1,38.2?");
    expect(url).toContain("access_token=pk.test");
    expect(url).toContain("steps=true");
    expect(url).toContain("geometries=geojson");
    expect(directionsUrl(pts(2), "walk", "t")).toContain("/mapbox/walking/");
    expect(directionsUrl(pts(2), "car", "t")).toContain("/mapbox/driving/");
  });
});

const base = { mode: "walk", token: "pk.test" } as const;

/** How a two-point request ends against this Mapbox. */
const kind = (fetch: DirectionsFetch) =>
  kindOf(fetchDirections({ ...base, points: pts(2), fetch }));

describe("fetchDirections", () => {
  it("returns each leg's metres, seconds and joined line", async () => {
    const legs = await fetchDirections({ ...base, points: pts(3), fetch: mapbox });
    expect(legs.map((l) => [l.meters, l.seconds])).toEqual([
      [100, 60],
      [101, 61],
    ]);
    // Two steps meeting at the midpoint: three points, not four, and no doubled end.
    expect(legs[0].line.type).toBe("LineString");
    expect(legs[0].line.coordinates).toHaveLength(3);
    expect(legs[0].line.coordinates[0]).toEqual([-9, 38]);
    expect(legs[0].line.coordinates[2]).toEqual([-8.99, 38.01]);
  });

  it("makes no request for fewer than two points", async () => {
    const fetch = vi.fn(mapbox);
    expect(await fetchDirections({ ...base, points: pts(1), fetch })).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("splits 26 points into two requests whose legs join up", async () => {
    const fetch = vi.fn(mapbox);
    const legs = await fetchDirections({ ...base, points: pts(26), fetch });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(coordsIn(fetch.mock.calls[0][0])).toHaveLength(25);
    expect(coordsIn(fetch.mock.calls[1][0])).toHaveLength(2);
    expect(legs).toHaveLength(25);
    for (let i = 1; i < legs.length; i++) {
      const prev = legs[i - 1].line.coordinates;
      expect(legs[i].line.coordinates[0]).toEqual(prev[prev.length - 1]);
    }
  });

  it("covers 49 points in exactly two requests", async () => {
    const fetch = vi.fn(mapbox);
    const legs = await fetchDirections({ ...base, points: pts(49), fetch });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(legs).toHaveLength(48);
  });

  it("draws a straight line for a leg that came back without steps", async () => {
    const fetch = answering({
      code: "Ok",
      routes: [{ legs: [{ distance: 5, duration: 4, steps: [] }] }],
    });
    const [leg] = await fetchDirections({ ...base, points: pts(2), fetch });
    expect(leg.line.coordinates).toEqual([
      [-9, 38],
      [-8.99, 38.01],
    ]);
  });

  it("reports no route, which Mapbox sends as a 200", async () => {
    for (const code of ["NoRoute", "NoSegment"]) {
      const fetch = answering({ code, routes: [] });
      expect(await kindOf(fetchDirections({ ...base, points: pts(2), fetch }))).toBe("no_route");
    }
  });

  it("reports a 429 with how long to wait", async () => {
    const fetch = answering({}, 429, { "Retry-After": "30" });
    const err = await fetchDirections({ ...base, points: pts(2), fetch }).catch((e) => e);
    expect(err).toBeInstanceOf(DirectionsError);
    expect(err.kind).toBe("rate_limited");
    expect(err.retryAfterSeconds).toBe(30);
  });

  it("reports other HTTP failures, a dropped connection and a wrong-shaped answer", async () => {
    expect(await kind(answering({ code: "Forbidden" }, 403))).toBe("http");
    expect(await kind(failing)).toBe("network");
    expect(await kind(answering({ code: "Ok", routes: [{ legs: [] }] }))).toBe("bad_response");
    expect(await kind(answering("nope"))).toBe("bad_response");
  });

  it("asks nothing without a token", async () => {
    const fetch = vi.fn(mapbox);
    expect(
      await kindOf(fetchDirections({ mode: "walk", token: undefined, points: pts(2), fetch })),
    ).toBe("no_token");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports an abort as an abort, before and during the request", async () => {
    const before = new AbortController();
    before.abort();
    const fetch = vi.fn(mapbox);
    expect(
      await kindOf(fetchDirections({ ...base, points: pts(2), fetch, signal: before.signal })),
    ).toBe("aborted");
    expect(fetch).not.toHaveBeenCalled();

    const during = new AbortController();
    const pending = kindOf(
      fetchDirections({ ...base, points: pts(2), fetch: hanging, signal: during.signal }),
    );
    during.abort();
    expect(await pending).toBe("aborted");
  });
});
