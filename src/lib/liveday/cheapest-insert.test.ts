import { describe, expect, it } from "vite-plus/test";
import type { TripStop } from "@/lib/api/trips";
import { cheapestInsert, extraMinutes } from "./cheapest-insert";
import { estimateSeconds } from "./estimate";

// Along one street in Barcelona, about 111 m per 0.001 of latitude.
const LON = 2.17;
const at = (lat: number) => ({ latitude: lat, longitude: LON });
const stop = (id: string, lat: number | undefined, over: Partial<TripStop> = {}): TripStop => ({
  id,
  poiId: "",
  orderIndex: 0,
  name: id,
  notes: "",
  ...(lat === undefined ? {} : at(lat)),
  ...over,
});
const day = (...stops: TripStop[]) => ({ stops: stops.map((s, i) => ({ ...s, orderIndex: i })) });

describe("cheapestInsert", () => {
  it("puts a place between the two stops it sits between, at almost no cost", () => {
    const got = cheapestInsert(
      day(stop("a", 41.38), stop("b", 41.39), stop("c", 41.4)),
      at(41.385),
    );
    expect(got?.afterStopId).toBe("a");
    expect(got?.seconds).toBeLessThan(1);
  });

  it("puts a place past the end after the last stop, costing the walk there", () => {
    const got = cheapestInsert(day(stop("a", 41.38), stop("b", 41.39)), at(41.395));
    expect(got?.afterStopId).toBe("b");
    expect(got?.seconds).toBeCloseTo(estimateSeconds(at(41.39), at(41.395), "walk"));
  });

  it("goes by the day's order, not the list's", () => {
    const stops = [
      { ...stop("c", 41.4), orderIndex: 2 },
      { ...stop("a", 41.38), orderIndex: 0 },
      { ...stop("b", 41.39), orderIndex: 1 },
    ];
    expect(cheapestInsert({ stops }, at(41.395))?.afterStopId).toBe("b");
  });

  it("leaves out stops already done or skipped, and stops with no position", () => {
    const got = cheapestInsert(
      day(
        stop("a", 41.38),
        stop("done", 41.3951, { mark: "done" }),
        stop("skipped", 41.3949, { mark: "skipped" }),
        stop("nowhere", undefined),
        stop("zero", 0, { longitude: 0 }),
      ),
      at(41.395),
    );
    expect(got?.afterStopId).toBe("a");
  });

  it("has no answer for a place or a day with no position", () => {
    expect(cheapestInsert(day(stop("a", 41.38)), {})).toBeUndefined();
    expect(cheapestInsert(day(stop("a", 41.38)), { latitude: 0, longitude: 0 })).toBeUndefined();
    expect(cheapestInsert(day(stop("a", undefined)), at(41.38))).toBeUndefined();
    expect(cheapestInsert(day(), at(41.38))).toBeUndefined();
  });
});

describe("extraMinutes", () => {
  it("rounds to minutes, never below one", () => {
    expect(extraMinutes(0)).toBe("~1 min");
    expect(extraMinutes(361)).toBe("~6 min");
  });
});
