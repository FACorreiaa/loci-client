import { describe, expect, it } from "vite-plus/test";
import type { Trip, TripDay, TripStop } from "~/lib/api/trips";
import { TripPace } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { pickToday } from "./today";
import {
  daysUntil,
  otherTrips,
  pickNextTrip,
  tripCoords,
  tripDateRange,
  tripStopCount,
  untilLabel,
} from "./next-trip";

// Wednesday 16 Sep 2026, noon local.
const now = new Date(2026, 8, 16, 12);

interface MakeTrip extends Partial<Omit<Trip, "days">> {
  dates?: (string | undefined)[];
  days?: TripDay[];
}

let seq = 0;
const makeTrip = ({ dates, days, ...rest }: MakeTrip = {}): Trip => {
  const id = rest.id ?? `trip-${++seq}`;
  return {
    id,
    userId: "u",
    cityName: "Porto",
    title: "Porto weekend",
    constraints: { pace: TripPace.UNSPECIFIED, interests: [] },
    stays: [],
    flights: [],
    days:
      days ??
      (dates ?? []).map((date, i) => ({
        id: `${id}-d${i}`,
        dayNumber: i + 1,
        date,
        stops: [],
      })),
    version: 0n,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    ...rest,
  };
};

describe("pickNextTrip", () => {
  it("returns undefined with no trips", () => {
    expect(pickNextTrip([], now, "old")).toBeUndefined();
  });

  it("picks the only future trip and marks it upcoming", () => {
    const t = makeTrip({ dates: ["2026-10-04", "2026-10-05"] });
    expect(pickNextTrip([t], now, "old")).toEqual({ trip: t, kind: "upcoming" });
  });

  it("picks the earliest of several future trips", () => {
    const later = makeTrip({ dates: ["2026-11-01"] });
    const sooner = makeTrip({ dates: ["2026-10-04"] });
    expect(pickNextTrip([later, sooner], now, "old")?.trip).toBe(sooner);
  });

  it("prefers a trip already underway over a later one", () => {
    const underway = makeTrip({ dates: ["2026-09-15", "2026-09-17"] });
    const later = makeTrip({ dates: ["2026-10-04"] });
    expect(pickNextTrip([later, underway], now, "old")).toEqual({
      trip: underway,
      kind: "upcoming",
    });
  });

  it("falls back to the most recently updated trip when none is ahead", () => {
    const old = makeTrip({ dates: ["2026-08-01"], updatedAt: "2026-08-02T00:00:00.000Z" });
    const newer = makeTrip({ dates: ["2026-07-01"], updatedAt: "2026-09-10T00:00:00.000Z" });
    expect(pickNextTrip([old, newer], now, "old")).toEqual({ trip: newer, kind: "latest-updated" });
  });

  it("ignores undated trips when a dated future trip exists", () => {
    const undated = makeTrip({ dates: [undefined], updatedAt: "2026-09-15T00:00:00.000Z" });
    const future = makeTrip({ dates: ["2026-10-04"] });
    expect(pickNextTrip([undated, future], now, "old")?.trip).toBe(future);
  });

  it("falls back to the newest undated trip when nothing is dated", () => {
    const a = makeTrip({ updatedAt: "2026-09-01T00:00:00.000Z" });
    const b = makeTrip({ updatedAt: "2026-09-12T00:00:00.000Z" });
    expect(pickNextTrip([a, b], now, "old")).toEqual({ trip: b, kind: "latest-updated" });
  });

  it("treats invalid date strings as undated", () => {
    const broken = makeTrip({ dates: ["soon"] });
    const future = makeTrip({ dates: ["2026-10-04"] });
    expect(pickNextTrip([broken, future], now, "old")?.trip).toBe(future);
  });
});

describe("pickNextTrip on a new server", () => {
  it("upcoming beats latest kept", () => {
    const kept = makeTrip({ dates: ["2026-08-01"], savedAt: "2026-09-10T00:00:00.000Z" });
    const ahead = makeTrip({ dates: ["2026-10-04"] });
    expect(pickNextTrip([kept, ahead], now, "new")).toEqual({ trip: ahead, kind: "upcoming" });
  });

  it("latest kept is the newest savedAt, not updatedAt", () => {
    const older = makeTrip({
      dates: ["2026-08-01"],
      savedAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-14T00:00:00.000Z",
    });
    const newer = makeTrip({
      dates: ["2026-07-01"],
      savedAt: "2026-09-05T00:00:00.000Z",
      updatedAt: "2026-09-06T00:00:00.000Z",
    });
    const draft = makeTrip({ dates: ["2026-07-01"], updatedAt: "2026-09-15T00:00:00.000Z" });
    expect(pickNextTrip([older, newer, draft], now, "new")).toEqual({
      trip: newer,
      kind: "latest-kept",
    });
  });

  it("ignores kept trips that belong to someone else", () => {
    const mine = makeTrip({ savedAt: "2026-09-01T00:00:00.000Z" });
    const theirs = makeTrip({
      savedAt: "2026-09-05T00:00:00.000Z",
      owner: { id: "o", displayName: "Ana" } as Trip["owner"],
    });
    expect(pickNextTrip([mine, theirs], now, "new")?.trip).toBe(mine);
  });

  it("a new server with only drafts shows no band", () => {
    const draft = makeTrip({ dates: ["2026-08-01"] });
    expect(pickNextTrip([draft], now, "new")).toBeUndefined();
  });

  it("an old server keeps the latest-updated fallback", () => {
    const kept = makeTrip({
      savedAt: "2026-09-10T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
    });
    const touched = makeTrip({ updatedAt: "2026-09-12T00:00:00.000Z" });
    for (const tracking of ["old", "unknown"] as const) {
      expect(pickNextTrip([kept, touched], now, tracking)).toEqual({
        trip: touched,
        kind: "latest-updated",
      });
    }
  });

  it("the band is hidden when a trip is in progress today", () => {
    const underway = makeTrip({ dates: ["2026-09-15", "2026-09-16"] });
    expect(pickToday([underway], now)).toBeDefined();
  });
});

describe("daysUntil", () => {
  it("is 0 for a trip starting today", () => {
    expect(daysUntil(makeTrip({ dates: ["2026-09-16"] }), now)).toBe(0);
  });

  it("is 1 for tomorrow", () => {
    expect(daysUntil(makeTrip({ dates: ["2026-09-17"] }), now)).toBe(1);
  });

  it("counts calendar days, not 24-hour spans", () => {
    const lateTonight = new Date(2026, 8, 16, 23, 59);
    expect(daysUntil(makeTrip({ dates: ["2026-09-17"] }), lateTonight)).toBe(1);
  });

  it("is negative while underway", () => {
    expect(daysUntil(makeTrip({ dates: ["2026-09-14", "2026-09-18"] }), now)).toBe(-2);
  });

  it("is undefined for an undated trip", () => {
    expect(daysUntil(makeTrip(), now)).toBeUndefined();
  });
});

describe("untilLabel", () => {
  it("names today, tomorrow, a count, underway, or nothing", () => {
    expect(untilLabel(0)).toBe("today");
    expect(untilLabel(1)).toBe("tomorrow");
    expect(untilLabel(12)).toBe("in 12 days");
    expect(untilLabel(-1)).toBe("underway");
    expect(untilLabel(undefined)).toBeUndefined();
  });
});

describe("tripCoords", () => {
  it("takes the first day with both coordinates", () => {
    const t = makeTrip({
      days: [
        { id: "a", dayNumber: 1, stops: [], cityLat: 41.15 },
        { id: "b", dayNumber: 2, stops: [], cityLat: 41.15, cityLon: -8.61 },
      ],
    });
    expect(tripCoords(t)).toEqual({ lat: 41.15, lon: -8.61 });
  });

  it("is undefined when no day is placed", () => {
    expect(tripCoords(makeTrip({ dates: ["2026-10-04"] }))).toBeUndefined();
  });
});

const stop = (n: string) => ({ id: n, poiId: n, orderIndex: 0, name: n, notes: "" });

describe("tripStopCount", () => {
  it("sums stops across days", () => {
    const t = makeTrip({
      days: [
        { id: "a", dayNumber: 1, stops: [stop("1"), stop("2")] },
        { id: "b", dayNumber: 2, stops: [stop("3"), stop("4"), stop("5")] },
      ],
    });
    expect(tripStopCount(t)).toBe(5);
    expect(tripStopCount(makeTrip())).toBe(0);
  });
});

describe("tripDateRange", () => {
  it("is undefined when undated and a range when dated", () => {
    expect(tripDateRange(makeTrip())).toBeUndefined();
    const s = tripDateRange(makeTrip({ dates: ["2026-10-04", "2026-10-06"] }))!;
    expect(s).toContain("4");
    expect(s).toContain("6");
  });
});

describe("otherTrips", () => {
  const trips = [
    makeTrip({ id: "a", updatedAt: "2026-09-01T00:00:00.000Z" }),
    makeTrip({ id: "b", updatedAt: "2026-09-05T00:00:00.000Z" }),
    makeTrip({ id: "c", updatedAt: "2026-09-03T00:00:00.000Z" }),
    makeTrip({ id: "d", updatedAt: "2026-09-04T00:00:00.000Z" }),
    makeTrip({ id: "e", updatedAt: "2026-09-02T00:00:00.000Z" }),
  ];

  it("drops the excluded trip and orders newest first", () => {
    expect(otherTrips(trips, "b").map((t) => t.id)).toEqual(["d", "c", "e", "a"]);
  });

  it("caps at the limit", () => {
    expect(otherTrips(trips, undefined, 2).map((t) => t.id)).toEqual(["b", "d"]);
  });

  it("excludes nothing when no id is given", () => {
    expect(otherTrips(trips, undefined)).toHaveLength(4);
    expect(otherTrips(trips, undefined, 10)).toHaveLength(5);
  });
});

const day = (stops: Partial<TripStop>[]): TripDay => ({
  id: "d1",
  dayNumber: 1,
  stops: stops.map((s, i) => ({
    id: `s${i}`,
    poiId: "",
    name: `S${i}`,
    notes: "",
    orderIndex: i,
    ...s,
  })) as TripStop[],
});

const ticked = (id: string, at: string, extra = {}) =>
  makeTrip({
    id,
    savedAt: "2026-01-01T00:00:00Z",
    days: [day([{ mark: "done", statusAt: at }, { mark: "open" }])],
    ...extra,
  });

describe("pick up (decision 8)", () => {
  it("an upcoming trip still wins", () => {
    const ahead = makeTrip({ id: "ahead", dates: ["2026-09-20"] });
    expect(
      pickNextTrip([ticked("old", "2026-03-03T10:00:00Z"), ahead], now, "new", { progress: true })
        ?.kind,
    ).toBe("upcoming");
  });
  it("with nothing upcoming, the most recently ticked unfinished trip", () => {
    const got = pickNextTrip(
      [ticked("a", "2026-03-03T10:00:00Z"), ticked("b", "2026-05-01T10:00:00Z")],
      now,
      "new",
      { progress: true },
    );
    expect(got).toMatchObject({ kind: "pick-up", trip: { id: "b" } });
  });
  it("a finished trip never takes the band, even with skips left", () => {
    const fin = makeTrip({
      id: "fin",
      savedAt: "2026-01-01T00:00:00Z",
      finishedAt: "2026-06-01T10:00:00Z",
      days: [day([{ mark: "done", statusAt: "2026-06-01T10:00:00Z" }, { mark: "skipped" }])],
    });
    expect(pickNextTrip([fin], now, "new", { progress: true })?.kind).toBe("latest-kept");
  });
  it("a trip with no ticks, or nothing left, is not picked up", () => {
    const none = makeTrip({
      id: "none",
      savedAt: "2026-01-01T00:00:00Z",
      days: [day([{ mark: "open" }])],
    });
    expect(pickNextTrip([none], now, "new", { progress: true })?.kind).toBe("latest-kept");
  });
  it("ticks marked seen from history do not make a trip walked", () => {
    const history = makeTrip({
      id: "history",
      savedAt: "2026-01-01T00:00:00Z",
      days: [
        day([
          { mark: "done", statusAt: "2026-06-01T10:00:00Z", fromHistory: true },
          { mark: "open" },
        ]),
      ],
    });
    expect(pickNextTrip([history], now, "new", { progress: true })?.kind).toBe("latest-kept");
    // Nor do they count as the latest tick: the walked trip is the one to pick up.
    const got = pickNextTrip(
      [
        ticked("walked", "2026-03-03T10:00:00Z"),
        makeTrip({
          id: "mixed",
          savedAt: "2026-01-01T00:00:00Z",
          days: [
            day([
              { mark: "done", statusAt: "2026-02-01T10:00:00Z" },
              { mark: "done", statusAt: "2026-06-01T10:00:00Z", fromHistory: true },
              { mark: "open" },
            ]),
          ],
        }),
      ],
      now,
      "new",
      { progress: true },
    );
    expect(got).toMatchObject({ kind: "pick-up", trip: { id: "walked" } });
  });
  it("someone else's trip and a draft are not picked up", () => {
    const theirs = ticked("theirs", "2026-05-01T10:00:00Z", { owner: { id: "u2" } as never });
    const draft = ticked("draft", "2026-05-01T10:00:00Z", { savedAt: undefined });
    expect(pickNextTrip([theirs, draft], now, "new", { progress: true })?.kind).not.toBe("pick-up");
  });
  it("with the switch off the pick is what it was", () =>
    expect(pickNextTrip([ticked("a", "2026-03-03T10:00:00Z")], now, "new")?.kind).toBe(
      "latest-kept",
    ));
});
