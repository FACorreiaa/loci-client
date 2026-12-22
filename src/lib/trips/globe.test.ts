import { describe, expect, it } from "vite-plus/test";
import type { Trip } from "~/lib/api/trips";
import { globeLegs, globeNodes, hasGlobeGeometry } from "./globe";

const trip = (over: Partial<Trip>) =>
  ({ id: "t1", cityName: "Lisbon", days: [], ...over }) as unknown as Trip;
const day = (over: Record<string, unknown> = {}) => ({ id: "d", dayNumber: 1, stops: [], ...over });

describe("trips on the globe", () => {
  it("has nothing to draw when no day or leg has a position", () => {
    expect(hasGlobeGeometry([])).toBe(false);
    expect(hasGlobeGeometry([trip({ days: [day()] as never })])).toBe(false);
  });

  it("puts one node per city, weighted by its days", () => {
    const trips = [
      trip({
        days: [
          day({ cityLat: 38.7, cityLon: -9.1 }),
          day({ cityLat: 38.7, cityLon: -9.1 }),
        ] as never,
      }),
      trip({ days: [day({ cityName: "Porto", cityLat: 41.1, cityLon: -8.6 })] as never }),
    ];
    expect(globeNodes(trips).map((n) => [n.label, n.weight])).toEqual([
      ["Lisbon", 2],
      ["Porto", 1],
    ]);
    expect(hasGlobeGeometry(trips)).toBe(true);
  });

  it("draws only legs with both ends", () => {
    const leg = { fromName: "A", toName: "B", distanceKm: 1, durationMins: 1, afterDay: 1 };
    const trips = [
      trip({
        legs: [
          { ...leg, id: "half", fromLat: 1, fromLon: 1 },
          { ...leg, id: "whole", fromLat: 1, fromLon: 1, toLat: 2, toLon: 2 },
        ],
      }),
    ];
    expect(globeLegs(trips).map((l) => l.id)).toEqual(["whole"]);
    expect(hasGlobeGeometry(trips)).toBe(true);
  });
});
