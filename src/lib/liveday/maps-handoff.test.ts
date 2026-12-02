import { describe, expect, it } from "vite-plus/test";
import {
  mapsHandoff,
  mapsSurface,
  waypointLimit,
  type HandoffInput,
  type HandoffMode,
} from "./maps-handoff";
import type { RoutePoint } from "./types";

/** A start and `n` stops, a hundredth of a degree apart. */
const route = (n: number): RoutePoint[] =>
  Array.from({ length: n + 1 }, (_, i) => ({
    position: { latitude: 38 + i / 100, longitude: -9 - i / 100 },
    stopId: i === 0 ? undefined : `s${i}`,
    doubtful: false,
  }));

const params = (url: string) => new URL(url).searchParams;

const modeSent = (mode: HandoffMode) =>
  params(mapsHandoff({ route: route(1), startKind: "hotel", mode, surface: "desktop" })!.url).get(
    "travelmode",
  );

const originSent = (startKind: HandoffInput["startKind"]) =>
  params(mapsHandoff({ route: route(2), startKind, mode: "walk", surface: "desktop" })!.url).get(
    "origin",
  );

describe("mapsHandoff", () => {
  it("links to Google's directions with destination, waypoints and mode", () => {
    const h = mapsHandoff({
      route: route(3),
      startKind: "hotel",
      mode: "walk",
      surface: "desktop",
    })!;
    expect(h.url.startsWith("https://www.google.com/maps/dir/?api=1&")).toBe(true);
    const q = params(h.url);
    expect(q.get("origin")).toBe("38,-9");
    expect(q.get("waypoints")).toBe("38.01,-9.01|38.02,-9.02");
    expect(q.get("destination")).toBe("38.03,-9.03");
    expect(q.get("travelmode")).toBe("walking");
    // The separator is sent encoded, as Google asks.
    expect(h.url).toContain("%7C");
    expect(h).toMatchObject({ stops: 3, total: 3, note: undefined });
  });

  it("names Google's travel modes", () => {
    expect([modeSent("walk"), modeSent("bike"), modeSent("car"), modeSent("transit")]).toEqual([
      "walking",
      "bicycling",
      "driving",
      "transit",
    ]);
  });

  it("leaves the origin out for my location and sends it for anything else", () => {
    expect(originSent("my_location")).toBeNull();
    for (const kind of ["hotel", "stop", "place", "map_point"] as const) {
      expect(originSent(kind)).toBe("38,-9");
    }
  });

  it("has no waypoints for a single stop", () => {
    const h = mapsHandoff({
      route: route(1),
      startKind: "hotel",
      mode: "car",
      surface: "desktop",
    })!;
    expect(params(h.url).has("waypoints")).toBe(false);
    expect(params(h.url).get("destination")).toBe("38.01,-9.01");
  });

  it("opens the next 4 stops in a mobile browser and says so", () => {
    const h = mapsHandoff({
      route: route(7),
      startKind: "my_location",
      mode: "walk",
      surface: "mobile_browser",
    })!;
    const q = params(h.url);
    expect(q.get("waypoints")?.split("|")).toHaveLength(3);
    expect(q.get("destination")).toBe("38.04,-9.04");
    expect(h).toMatchObject({ stops: 4, total: 7, note: "Opens the next 4 stops" });

    // Exactly at the limit there is nothing to say.
    expect(
      mapsHandoff({ route: route(4), startKind: "hotel", mode: "walk", surface: "mobile_browser" })
        ?.note,
    ).toBeUndefined();
  });

  it("carries 9 waypoints on desktop and in the app", () => {
    for (const surface of ["desktop", "app"] as const) {
      const h = mapsHandoff({ route: route(12), startKind: "hotel", mode: "bike", surface })!;
      expect(params(h.url).get("waypoints")?.split("|")).toHaveLength(9);
      expect(h).toMatchObject({ stops: 10, total: 12, note: "Opens the next 10 stops" });
    }
    expect([
      waypointLimit("mobile_browser"),
      waypointLimit("desktop"),
      waypointLimit("app"),
    ]).toEqual([3, 9, 9]);
  });

  it("takes transit one leg at a time: the start to the next open stop", () => {
    const h = mapsHandoff({
      route: route(5),
      startKind: "hotel",
      mode: "transit",
      surface: "desktop",
    })!;
    const q = params(h.url);
    expect(q.has("waypoints")).toBe(false);
    expect(q.get("origin")).toBe("38,-9");
    expect(q.get("destination")).toBe("38.01,-9.01");
    expect(h).toMatchObject({ stops: 1, total: 5, note: "Opens the next stop" });
  });

  it("is nothing when every stop is done", () => {
    expect(
      mapsHandoff({ route: route(0), startKind: "hotel", mode: "walk", surface: "desktop" }),
    ).toBeUndefined();
    expect(
      mapsHandoff({ route: [], startKind: "hotel", mode: "walk", surface: "desktop" }),
    ).toBeUndefined();
  });
});

describe("mapsSurface", () => {
  it("tells a phone browser from a desktop one", () => {
    expect(
      mapsSurface(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit Mobile/15E148",
      ),
    ).toBe("mobile_browser");
    expect(mapsSurface("Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130 Mobile Safari")).toBe(
      "mobile_browser",
    );
    expect(mapsSurface("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15")).toBe(
      "desktop",
    );
    expect(mapsSurface(undefined)).toBe("desktop");
  });
});
