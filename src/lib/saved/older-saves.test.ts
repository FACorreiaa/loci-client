import { describe, expect, it } from "vite-plus/test";
import type { OfflineItinerary } from "~/lib/itinerary-offline-store";
import type { Trip } from "~/lib/api/trips";
import { composeTripRows, splitOlderSaves, tripsToSaved } from "./older-saves";

const trip = (over: Partial<Trip> = {}): Trip =>
  ({
    id: "t1",
    userId: "u1",
    cityName: "Lisbon",
    title: "Lisbon weekend",
    days: [{ id: "d1", dayNumber: 1, stops: [{}, {}] }],
    savedAt: "2026-11-01T10:00:00Z",
    ...over,
  }) as unknown as Trip;

const now = new Date("2026-12-01T00:00:00Z");
const dayOf = (marks: string[]) => ({
  id: "d1",
  dayNumber: 1,
  stops: marks.map((mark, i) => ({ id: `s${i}`, mark })),
});

const bm = (id: string, title: string, session_id?: string) => ({
  id,
  title,
  session_id,
  created_at: "2026-10-01T00:00:00Z",
});

const copy = (id: string, title: string, tripId?: string): OfflineItinerary => ({
  id,
  title,
  cityName: "Lisbon",
  payload: {},
  stopCount: 2,
  savedAt: "2026-10-02T00:00:00Z",
  sourceUrl: "",
  tripId,
});

const ids = (l: { id: string }[]) => l.map((b) => b.id);

describe("splitOlderSaves", () => {
  it("rule 1 drops a bookmark whose id is a trip id", () => {
    expect(ids(splitOlderSaves([bm("t1", "x")], [trip()], [], []))).toEqual([]);
  });

  it("rule 2 drops a bookmark by source session", () => {
    const t = trip({ sourceSessionId: "s1" });
    expect(ids(splitOlderSaves([bm("b1", "other", "s1")], [t], [], []))).toEqual([]);
  });

  it("rule 2 drops a bookmark by a multi-city session", () => {
    const t = trip({
      cities: [
        { cityName: "A", sessionId: "sa", nights: 1, orderIndex: 0 },
        { cityName: "B", sessionId: "sb", nights: 1, orderIndex: 1 },
      ],
    });
    expect(ids(splitOlderSaves([bm("b1", "other", "sb")], [t], [], []))).toEqual([]);
  });

  it("rule 3 drops a bookmark folded into a device copy of a kept trip", () => {
    // No shared session and a different title from the trip: only the device
    // copy (same title as the bookmark) links them.
    const out = splitOlderSaves(
      [bm("b1", "Old name", "sX")],
      [trip()],
      [],
      [copy("sY", "Old name", "t1")],
    );
    expect(ids(out)).toEqual([]);
  });

  it("rule 3 keeps a bookmark whose device copy belongs to no trip", () => {
    const out = splitOlderSaves([bm("b1", "Old name")], [trip()], [], [copy("sY", "Old name")]);
    expect(ids(out)).toEqual(["b1"]);
  });

  it("rule 4 drops a sessionless bookmark by normalised title", () => {
    const out = splitOlderSaves([bm("b1", "  LISBON   weekend ")], [trip()], [], []);
    expect(ids(out)).toEqual([]);
  });

  it("rule 4 does not apply to a bookmark that has a session", () => {
    const out = splitOlderSaves([bm("b1", "Lisbon weekend", "other")], [trip()], [], []);
    expect(ids(out)).toEqual(["b1"]);
  });

  it("a deleted trip's bookmark stays hidden", () => {
    const gone = trip({ id: "t2", sourceSessionId: "s2", savedAt: undefined });
    expect(ids(splitOlderSaves([bm("b1", "z", "s2")], [], [gone], []))).toEqual([]);
  });

  it("an unmatched bookmark lands in older saves", () => {
    expect(ids(splitOlderSaves([bm("b1", "Rome")], [trip()], [], []))).toEqual(["b1"]);
  });
});

describe("tripsToSaved", () => {
  it("links to the trip and takes savedAt from it", () => {
    const [row] = tripsToSaved([trip()]);
    expect(row).toMatchObject({
      key: "trip:t1",
      href: "/trips/t1",
      tripId: "t1",
      savedAt: "2026-11-01T10:00:00Z",
      stopCount: 2,
    });
  });
});

describe("composeTripRows", () => {
  it("folds a kept trip's device copy into its row and keeps the badge", () => {
    const { trips, older } = composeTripRows(
      [trip()],
      [],
      [copy("sY", "Lisbon weekend", "t1"), copy("sZ", "Rome")],
      [],
    );
    expect(trips[0].offlineId).toBe("sY");
    expect(older.map((o) => o.offlineId)).toEqual(["sZ"]);
  });

  it("a device copy of a deleted trip is hidden", () => {
    const gone = trip({ id: "t2", savedAt: undefined });
    const { older } = composeTripRows([], [gone], [copy("sD", "Gone", "t2")], []);
    expect(older).toEqual([]);
  });

  it("a second device copy of a kept trip folds into it", () => {
    const { trips, older } = composeTripRows(
      [trip()],
      [],
      [copy("sA", "Lisbon weekend", "t1"), copy("sB", "Lisbon weekend", "t1")],
      [],
    );
    expect(trips[0].offlineId).toBe("sA");
    expect(older).toEqual([]);
  });

  it("a detached copy of a deleted trip is hidden by its session", () => {
    // Deleting detaches tripId from the stored copy; the session still links it.
    const gone = trip({ id: "t2", savedAt: undefined, sourceSessionId: "sD" });
    const { older } = composeTripRows([], [gone], [copy("sD", "Gone")], []);
    expect(older).toEqual([]);
  });

  it("a detached copy of a restored, now kept, trip folds into its row", () => {
    const back = trip({ id: "t2", sourceSessionId: "sD" });
    const { trips, older } = composeTripRows([back], [], [copy("sD", "Gone")], []);
    expect(trips[0].offlineId).toBe("sD");
    expect(older).toEqual([]);
  });
});

// A draft is a trip the user has not kept: its id and sessions still mark
// its own bookmarks and copies, but a title alone is too weak a link to hide
// a bookmark that may be a different itinerary of the same name.
const draft = (over: Partial<Trip> = {}) =>
  trip({ id: "d1", title: "Porto days", savedAt: undefined, sourceSessionId: "sP", ...over });

describe("drafts on Saved", () => {
  it("a sessionless bookmark sharing a draft's title stays in Older saves", () => {
    const { older } = composeTripRows([], [], [], [bm("b1", "  porto   DAYS ")], [draft()]);
    expect(older.map((o) => o.cloudId)).toEqual(["b1"]);
  });

  it("a bookmark whose session is a draft's stays hidden", () => {
    const { trips, older } = composeTripRows([], [], [], [bm("b1", "Elsewhere", "sP")], [draft()]);
    expect(trips).toEqual([]);
    expect(older).toEqual([]);
  });

  it("a bookmark whose id is a draft's id stays hidden", () => {
    expect(ids(splitOlderSaves([bm("d1", "x")], [], [], [], [draft()]))).toEqual([]);
  });

  it("a draft's device copy stays hidden by trip id or by session", () => {
    const { older } = composeTripRows(
      [],
      [],
      [copy("sQ", "Porto days", "d1"), copy("sP", "Porto days")],
      [],
      [draft()],
    );
    expect(older).toEqual([]);
  });

  it("a bookmark folded into a draft's device copy by session stays hidden", () => {
    // The copy names the draft; the bookmark shares the copy's session only.
    const out = splitOlderSaves(
      [bm("b1", "Other name", "sQ")],
      [],
      [],
      [copy("sQ", "Porto days", "d1")],
      [draft()],
    );
    expect(ids(out)).toEqual([]);
  });

  it("a bookmark folded into a draft's device copy by title alone stays in Older saves", () => {
    const out = splitOlderSaves(
      [bm("b1", "Porto days", "sX")],
      [],
      [],
      [copy("sQ", "Porto days", "d1")],
      [draft()],
    );
    expect(ids(out)).toEqual(["b1"]);
  });

  it("a kept trip still hides a sessionless bookmark by title", () => {
    const out = splitOlderSaves(
      [bm("b1", "Porto days")],
      [draft({ savedAt: "2026-11-01" })],
      [],
      [],
    );
    expect(ids(out)).toEqual([]);
  });
});

describe("progress on a row", () => {
  it("a kept trip's row carries its progress line when the switch is on", () => {
    const t = trip({
      savedAt: "2026-01-01T00:00:00.000Z",
      days: [dayOf(["done", "open"])] as never,
    });
    expect(tripsToSaved([t], { progress: true, now })[0].progress).toBe("1 of 2 seen");
    expect(tripsToSaved([t])[0].progress).toBeUndefined();
    expect(composeTripRows([t], [], [], [], [], { progress: true, now }).trips[0].progress).toBe(
      "1 of 2 seen",
    );
  });
});
