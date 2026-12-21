import { describe, expect, it } from "vite-plus/test";
import type { Trip } from "@/lib/api/trips";
import {
  allowedView,
  chooseView,
  cityFromParam,
  dayAccessOf,
  dayIdFromParam,
  dayOpens,
  fixFromParam,
  holdsSession,
  itineraryScreen,
  openingDayId,
  planOf,
  viewFromParam,
  withSeenStops,
  withStopMark,
} from "./live-day-host";

const stop = (id: string) => ({ id, name: id, poiId: "", orderIndex: 0, notes: "" });
const day = (n: number, stops: string[], over: object = {}) => ({
  id: `d${n}`,
  dayNumber: n,
  stops: stops.map(stop),
  ...over,
});
const trip = (days: ReturnType<typeof day>[]) => ({ days }) as unknown as Trip;
const tripWith = (over: { stops: Record<string, unknown>[] }) =>
  ({
    id: "t",
    days: [
      { id: "d1", dayNumber: 1, stops: over.stops.map((s) => ({ ...stop(String(s.id)), ...s })) },
    ],
  }) as unknown as Trip;
const TODAY = new Date(2026, 11, 3, 15);

describe("openingDayId", () => {
  it("opens on the first day with stops when the trip is not under way", () => {
    expect(openingDayId(trip([day(1, []), day(2, ["a"])]), TODAY)).toBe("d2");
  });

  it("opens on today's day when the trip is under way", () => {
    const t = trip([
      day(1, ["a"], { date: "2026-12-02T00:00:00.000Z" }),
      day(2, ["b"], { date: "2026-12-03T00:00:00.000Z" }),
    ]);
    expect(openingDayId(t, TODAY)).toBe("d2");
  });

  it("answers nothing for a travel day today, an empty day today, and a trip with no stops", () => {
    const travelling = trip([
      day(1, ["a"]),
      day(2, ["b"], { date: "2026-12-03T00:00:00.000Z", travelDay: true }),
    ]);
    expect(openingDayId(travelling, TODAY)).toBeUndefined();
    expect(
      openingDayId(trip([day(1, ["a"]), day(2, [], { date: "2026-12-03" })]), TODAY),
    ).toBeUndefined();
    expect(openingDayId(trip([day(1, []), day(2, [])]), TODAY)).toBeUndefined();
    expect(openingDayId(trip([]), TODAY)).toBeUndefined();
  });

  it("skips a travel day when looking for the first day", () => {
    expect(openingDayId(trip([day(1, ["a"], { travelDay: true }), day(2, ["b"])]), TODAY)).toBe(
      "d2",
    );
  });
});

describe("chooseView", () => {
  const base = { pointsIntoOverview: false, openingDayId: "d1" };

  it("is the day screen by default and Overview when there is no day to open", () => {
    expect(chooseView(base)).toBe("day");
    expect(chooseView({ ...base, openingDayId: undefined })).toBe("overview");
  });

  it("does what the link says", () => {
    expect(chooseView({ ...base, asked: "overview" })).toBe("overview");
    expect(chooseView({ ...base, openingDayId: undefined, asked: "day" })).toBe("day");
    expect(chooseView({ ...base, pointsIntoOverview: true, asked: "day" })).toBe("day");
  });

  it("sends a link into Overview's content to Overview", () => {
    expect(chooseView({ ...base, pointsIntoOverview: true })).toBe("overview");
  });

  it("opens on Overview for waiting suggestions, unless the link names a view or a day", () => {
    const waiting = { ...base, suggestionsWaiting: true };
    expect(chooseView(waiting)).toBe("overview");
    expect(chooseView({ ...waiting, asked: "day" })).toBe("day");
    expect(chooseView({ ...waiting, askedDay: day(2, ["a"]) })).toBe("day");
  });

  it("opens a named day, unless it is a travel day or has no stops", () => {
    expect(chooseView({ ...base, openingDayId: undefined, askedDay: day(2, ["a"]) })).toBe("day");
    expect(chooseView({ ...base, askedDay: day(2, []) })).toBe("overview");
    expect(chooseView({ ...base, askedDay: day(2, ["a"], { travelDay: true }) })).toBe("overview");
  });
});

describe("the small ones", () => {
  it("reads ?view= and ?day=", () => {
    expect(viewFromParam("day")).toBe("day");
    expect(viewFromParam("overview")).toBe("overview");
    expect(viewFromParam("map")).toBeUndefined();
    expect(viewFromParam(undefined)).toBeUndefined();
    const t = trip([day(1, ["a"]), day(2, ["b"])]);
    expect(dayIdFromParam(t, "2")).toBe("d2");
    expect(dayIdFromParam(t, "9")).toBeUndefined();
    expect(dayIdFromParam(t, "d2")).toBeUndefined();
    expect(dayIdFromParam(t, undefined)).toBeUndefined();
  });

  it("reads ?view=left and ?city=", () => {
    expect(viewFromParam("left")).toBe("left");
    expect(cityFromParam("porto")).toBe("porto");
    expect(cityFromParam("")).toBeUndefined();
    expect(cityFromParam(["a"])).toBeUndefined();
  });

  it("the walk is for the owner with the switch on; otherwise the link is a plain link", () => {
    expect(allowedView("left", { owner: true, progressOn: true })).toBe("left");
    expect(allowedView("left", { owner: false, progressOn: true })).toBeUndefined();
    expect(allowedView("left", { owner: true, progressOn: false })).toBeUndefined();
    expect(allowedView("overview", { owner: false, progressOn: false })).toBe("overview");
    expect(allowedView(undefined, { owner: true, progressOn: true })).toBeUndefined();
  });

  it("knows a day worth opening", () => {
    expect(dayOpens(day(1, ["a"]))).toBe(true);
    expect(dayOpens(day(1, []))).toBe(false);
    expect(dayOpens({ ...day(1, ["a"]), travelDay: true })).toBe(false);
  });

  it("lets only the signed-in owner change things", () => {
    expect(dayAccessOf({}, true)).toBe("owner");
    expect(dayAccessOf({ viewerRole: "owner" }, true)).toBe("owner");
    expect(dayAccessOf({ viewerRole: "co_planner", owner: { id: "u2" } as never }, true)).toBe(
      "read_only",
    );
    expect(dayAccessOf({ viewerRole: "viewer", owner: { id: "u2" } as never }, true)).toBe(
      "read_only",
    );
    expect(dayAccessOf({}, false)).toBe("signed_out");
  });

  it("counts a session whose profile has not loaded as signed in", () => {
    // Offline, the API down, or still loading: the token is what there is.
    expect(holdsSession(false, "a.b.c")).toBe(true);
    expect(holdsSession(true, null)).toBe(true);
    expect(holdsSession(false, null)).toBe(false);
    expect(holdsSession(false, "")).toBe(false);
    expect(dayAccessOf({}, holdsSession(false, "a.b.c"))).toBe("owner");
  });

  it("writes a tick into the trip without touching the other days", () => {
    const t = trip([day(1, ["a", "b"]), day(2, ["c"])]);
    const next = withStopMark(t, "b", "done");
    expect(next.days[0].stops.map((s) => s.mark)).toEqual([undefined, "done"]);
    expect(next.days[1]).toBe(t.days[1]);
    expect(t.days[0].stops[1].mark).toBeUndefined();
  });

  it("planOf drops everything a tick changes, so a finishing tick is the same plan", () => {
    const before = tripWith({ stops: [{ id: "s1" }] });
    const after = {
      ...before,
      finishedAt: "2026-03-03T10:00:00.000Z",
      walkVisits: 1,
      days: before.days.map((d) => ({
        ...d,
        completedAt: "2026-03-03T10:00:00.000Z",
        stops: d.stops.map((s) => ({
          ...s,
          mark: "done" as const,
          statusAt: "2026-03-03T10:00:00.000Z",
          fromHistory: true,
        })),
      })),
    };
    expect(planOf(after)).toEqual(planOf(before));
  });

  it("withStopMark dates a tick and clears a history tick", () => {
    const t = withStopMark(
      tripWith({ stops: [{ id: "s1", fromHistory: true, mark: "done" }] }),
      "s1",
      "done",
      "2026-04-12T09:00:00.000Z",
    );
    expect(t.days[0].stops[0]).toMatchObject({
      mark: "done",
      statusAt: "2026-04-12T09:00:00.000Z",
    });
    expect(t.days[0].stops[0].fromHistory).toBeUndefined();
  });

  it("withStopMark reopening clears the tick time", () =>
    expect(
      withStopMark(tripWith({ stops: [{ id: "s1", mark: "done", statusAt: "x" }] }), "s1", "open")
        .days[0].stops[0].statusAt,
    ).toBeUndefined());
});

describe("itineraryScreen", () => {
  const ready = { tripReady: true, days: 2, streaming: false, multiCity: false, opensOnDay: true };

  it("is the day once the trip behind the itinerary is ready", () => {
    expect(itineraryScreen(ready)).toBe("day");
  });

  it("stays the page as it was while the answer streams", () => {
    expect(itineraryScreen({ ...ready, streaming: true })).toBe("page");
    // Even after the traveller had asked for the day.
    expect(itineraryScreen({ ...ready, streaming: true, picked: "day" })).toBe("page");
  });

  it("stays the page as it was with no trip, on a multi-city page and for a trip with no days", () => {
    expect(itineraryScreen({ ...ready, tripReady: false })).toBe("page");
    expect(itineraryScreen({ ...ready, multiCity: true })).toBe("page");
    expect(itineraryScreen({ ...ready, days: 0 })).toBe("page");
  });

  it("opens on Overview when no day is worth opening on, and still lets the day be asked for", () => {
    expect(itineraryScreen({ ...ready, opensOnDay: false })).toBe("overview");
    expect(itineraryScreen({ ...ready, opensOnDay: false, picked: "day" })).toBe("day");
  });

  it("is Overview once the traveller picks it, and the day again when they go back", () => {
    expect(itineraryScreen({ ...ready, picked: "overview" })).toBe("overview");
    expect(itineraryScreen({ ...ready, picked: "day" })).toBe("day");
  });
});

describe("fixFromParam", () => {
  it("reads the four fix words and nothing else", () => {
    expect(fixFromParam("late")).toBe("running_late");
    expect(fixFromParam("rain")).toBe("raining");
    expect(fixFromParam("closed")).toBe("closed");
    expect(fixFromParam("cut")).toBe("cut_one");
    expect(fixFromParam("x")).toBeUndefined();
    expect(fixFromParam("raining")).toBeUndefined();
    expect(fixFromParam(undefined)).toBeUndefined();
    expect(fixFromParam(["rain"])).toBeUndefined();
  });

  it("withSeenStops ticks the stops as seen before", () => {
    const t = withSeenStops(
      tripWith({ stops: [{ id: "s1" }, { id: "s2" }] }),
      ["s2"],
      "2026-12-17T12:00:00.000Z",
    );
    expect(t.days[0].stops[0].mark).toBeUndefined();
    expect(t.days[0].stops[1]).toMatchObject({
      mark: "done",
      fromHistory: true,
      statusAt: "2026-12-17T12:00:00.000Z",
    });
  });
});
