import { describe, expect, it } from "vite-plus/test";
import type { Trip, TripStay } from "@/lib/api/trips";
import { liveDayOf, openStops, positionOf, routeOf } from "./day-model";
import type { SourceStop } from "./types";

const stop = (over: Partial<SourceStop> & { id: string }): SourceStop => ({
  poiId: "",
  orderIndex: 0,
  name: over.id.toUpperCase(),
  notes: "",
  ...over,
});

const at = (latitude: number, longitude: number) => ({ latitude, longitude });

const trip = (
  days: { id: string; cityName?: string; stops: SourceStop[] }[],
  stays: Partial<TripStay>[] = [],
) =>
  ({
    id: "t1",
    cityName: "Lisbon",
    version: 3n,
    days: days.map((d, i) => ({ dayNumber: i + 1, ...d })),
    stays,
  }) as unknown as Trip;

describe("positionOf", () => {
  it("treats 0,0 and missing halves as no position", () => {
    expect(positionOf({ latitude: 0, longitude: 0 })).toBeUndefined();
    expect(positionOf({ latitude: 38.7 })).toBeUndefined();
    expect(positionOf({ latitude: Number.NaN, longitude: 1 })).toBeUndefined();
    expect(positionOf({ latitude: 0, longitude: -9.1 })).toEqual(at(0, -9.1));
  });
});

describe("liveDayOf", () => {
  it("returns nothing for a day the trip does not have", () => {
    expect(liveDayOf(trip([]), "nope")).toBeUndefined();
  });

  it("lists stops in the day's order with status, position and lock", () => {
    const day = liveDayOf(
      trip([
        {
          id: "d1",
          stops: [
            stop({ id: "b", orderIndex: 1, mark: "done", ...at(38.71, -9.13) }),
            stop({ id: "a", orderIndex: 0, locked: true, ...at(38.7, -9.14) }),
            stop({ id: "c", orderIndex: 2, latitude: 0, longitude: 0 }),
          ],
        },
      ]),
      "d1",
    )!;
    expect(day.stops.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(day.stops.map((s) => s.status)).toEqual(["open", "done", "open"]);
    expect(day.stops.map((s) => s.locked)).toEqual([true, false, false]);
    expect(day.stops[0].position).toEqual(at(38.7, -9.14));
    expect(day.stops[2].position).toBeUndefined();
    expect(day.city).toBe("Lisbon");
  });

  it("reads a lock defensively: only a real true counts", () => {
    const odd = { ...stop({ id: "a" }), locked: "yes" } as unknown as SourceStop;
    const day = liveDayOf(trip([{ id: "d1", stops: [odd] }]), "d1")!;
    expect(day.stops[0].locked).toBe(false);
  });

  it("flags a NOT_FOUND stop only when another stop in the city is checked", () => {
    const notFound = { status: "not_found", hours: "not_listed" } as const;
    const checked = { status: "checked", hours: "listed" } as const;

    const covered = liveDayOf(
      trip([
        { id: "d1", stops: [stop({ id: "a", check: notFound }), stop({ id: "b", orderIndex: 1 })] },
        // Same city, another day: still proves the map covers it.
        { id: "d2", stops: [stop({ id: "c", check: checked })] },
      ]),
      "d1",
    )!;
    expect(covered.stops.map((s) => s.doubtful)).toEqual([true, false]);

    const uncovered = liveDayOf(
      trip([
        { id: "d1", cityName: "Tokyo", stops: [stop({ id: "a", check: notFound })] },
        { id: "d2", cityName: "Lisbon", stops: [stop({ id: "c", check: checked })] },
      ]),
      "d1",
    )!;
    expect(uncovered.stops[0].doubtful).toBe(false);
  });

  it("flags a moved stop when told it moved, and never on its own check alone", () => {
    const checked = { status: "checked", hours: "listed" } as const;
    const days = [
      {
        id: "d1",
        stops: [
          stop({ id: "a", check: checked }),
          stop({ id: "b", orderIndex: 1, check: checked }),
        ],
      },
    ];
    const moved = liveDayOf(trip(days), "d1", { movedFar: (s) => s.id === "a" })!;
    expect(moved.stops.map((s) => s.doubtful)).toEqual([true, false]);

    const alone = liveDayOf(
      trip([{ id: "d1", stops: [stop({ id: "a", check: checked })] }]),
      "d1",
      {
        movedFar: () => true,
      },
    )!;
    expect(alone.stops[0].doubtful).toBe(false);
  });

  it("takes the hotel from the stay in the day's city, when it has a position", () => {
    const days = [{ id: "d1", cityName: "Porto", stops: [] }];
    const stays = [
      { cityName: "Lisbon", name: "Lisbon Inn", ...at(38.7, -9.1) },
      { cityName: "porto", name: "Porto Inn", ...at(41.15, -8.61) },
    ];
    expect(liveDayOf(trip(days, stays), "d1")!.hotel).toEqual({
      name: "Porto Inn",
      position: at(41.15, -8.61),
    });
    expect(
      liveDayOf(
        trip(days, [{ cityName: "Porto", name: "Nowhere", latitude: 0, longitude: 0 }]),
        "d1",
      )!.hotel,
    ).toBeUndefined();
  });
});

describe("routeOf", () => {
  const day = liveDayOf(
    trip([
      {
        id: "d1",
        stops: [
          stop({ id: "a", orderIndex: 0, ...at(1, 1) }),
          stop({ id: "b", orderIndex: 1, mark: "done", ...at(2, 2) }),
          stop({ id: "c", orderIndex: 2 }),
          stop({ id: "d", orderIndex: 3, mark: "skipped", ...at(4, 4) }),
          stop({ id: "e", orderIndex: 4, ...at(5, 5) }),
        ],
      },
    ]),
    "d1",
  )!;

  it("runs from the start through the open stops that have a position", () => {
    expect(openStops(day).map((s) => s.id)).toEqual(["a", "e"]);
    const route = routeOf(day, { position: at(9, 9) });
    expect(route.map((p) => p.stopId)).toEqual([undefined, "a", "e"]);
    expect(route[0].position).toEqual(at(9, 9));
  });

  it("begins at a start that is one of the stops and does not visit it twice", () => {
    const route = routeOf(day, { position: at(5, 5), stopId: "e" });
    expect(route.map((p) => p.stopId)).toEqual(["e", "a"]);
  });

  it("has no route without a start, and a lone point when every stop is done", () => {
    expect(routeOf(day, undefined)).toEqual([]);
    const done = liveDayOf(
      trip([{ id: "d1", stops: [stop({ id: "a", mark: "done", ...at(1, 1) })] }]),
      "d1",
    )!;
    expect(routeOf(done, { position: at(9, 9) })).toHaveLength(1);
  });
});
