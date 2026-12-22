import { describe, expect, it } from "vite-plus/test";
import type { Trip, TripDay, TripStop } from "~/lib/api/trips";
import type { StopMark } from "~/lib/api/gamification";
import {
  beenHereLabel,
  cardProgressLine,
  dayIdOfStop,
  earnedLine,
  finishOnLine,
  pickUpHref,
  progressLine,
  progressOf,
  stampDate,
  stampOf,
  stampText,
  finishesTrip,
  unstampedDays,
} from "./progress";

const now = new Date("2026-12-17T12:00:00Z");
const UTC = "UTC";

interface Extra {
  finishedAt?: string;
  walkVisits?: number;
  statusAt?: Record<string, string>;
  fromHistory?: string[];
  completedAt?: string[];
}

/** One day per inner array; stop ids s1…, day ids d1…. */
function trip(marks: StopMark[][], extra: Extra = {}) {
  let n = 0;
  const days = marks.map((row, i) => {
    const stops = row.map((mark) => {
      const id = `s${++n}`;
      return {
        id,
        mark,
        statusAt: extra.statusAt?.[id],
        fromHistory: extra.fromHistory?.includes(id) || undefined,
      } as TripStop;
    });
    const id = `d${i + 1}`;
    return {
      id,
      stops,
      completedAt: extra.completedAt?.includes(id) ? "2026-01-01T00:00:00Z" : undefined,
    } as TripDay;
  });
  return { days, finishedAt: extra.finishedAt, walkVisits: extra.walkVisits } as Pick<
    Trip,
    "days" | "finishedAt" | "walkVisits"
  >;
}

describe("progressOf", () => {
  it("counts done as seen and skipped as left", () =>
    expect(
      progressOf(
        trip([
          ["done", "done"],
          ["open", "skipped"],
        ]),
      ),
    ).toMatchObject({ total: 4, seen: 2, open: 1, skipped: 1, left: 2, everyStop: false }));
  it("a travel day with no stops adds nothing", () =>
    expect(progressOf(trip([["done"], []])).total).toBe(1));
  it("reads unsent ticks through markOf", () =>
    expect(progressOf(trip([["open", "open"]]), (id, s) => (id === "s1" ? "done" : s)).seen).toBe(
      1,
    ));
  it("last walked ignores history ticks", () =>
    expect(
      progressOf(
        trip([["done", "done"]], {
          statusAt: { s1: "2026-03-03T10:00:00Z", s2: "2026-05-01T10:00:00Z" },
          fromHistory: ["s2"],
        }),
      ).lastWalkedAt,
    ).toBe("2026-03-03T10:00:00Z"));
  it("every stop needs the finish and every stop done", () => {
    expect(progressOf(trip([["done"]], { finishedAt: "2026-04-12T10:00:00Z" })).everyStop).toBe(
      true,
    );
    expect(progressOf(trip([["done"]])).everyStop).toBe(false);
    expect(
      progressOf(trip([["done", "skipped"]], { finishedAt: "2026-04-12T10:00:00Z" })).everyStop,
    ).toBe(false);
    expect(progressOf(trip([[]], { finishedAt: "2026-04-12T10:00:00Z" })).everyStop).toBe(false);
  });
});

describe("stampDate", () => {
  it("this year has no year", () =>
    expect(stampDate("2026-03-03T10:00:00Z", now, UTC)).toBe("3 Mar"));
  it("another year carries it", () =>
    expect(stampDate("2025-03-03T10:00:00Z", now, UTC)).toBe("3 Mar 2025"));
  it("reads the date in the zone given", () =>
    expect(stampDate("2026-03-03T23:30:00Z", now, "Asia/Tokyo")).toBe("4 Mar"));
});

describe("cardProgressLine", () => {
  it("nothing with no ticks", () =>
    expect(cardProgressLine(trip([["open", "open"]]), now, UTC)).toBeUndefined());
  it("nothing with only skips", () =>
    expect(cardProgressLine(trip([["skipped"]]), now, UTC)).toBeUndefined());
  it("counts while under way", () =>
    expect(cardProgressLine(trip([["done", "open", "skipped"]]), now, UTC)).toBe("1 of 3 seen"));
  it("the finish wins over the count", () =>
    expect(
      cardProgressLine(
        trip([["done", "skipped"]], { finishedAt: "2026-03-03T10:00:00Z" }),
        now,
        UTC,
      ),
    ).toBe("Finished 3 Mar"));
  it("every stop", () =>
    expect(
      cardProgressLine(trip([["done"]], { finishedAt: "2026-03-03T10:00:00Z" }), now, UTC),
    ).toBe("Every stop"));
});

describe("progressLine", () => {
  it("nothing with no ticks", () =>
    expect(progressLine(progressOf(trip([["open"]])), now, UTC)).toBeUndefined());
  it("count and last walk", () =>
    expect(
      progressLine(
        progressOf(trip([["done", "open"]], { statusAt: { s1: "2026-03-03T10:00:00Z" } })),
        now,
        UTC,
      ),
    ).toBe("1 of 2 seen · last walked 3 Mar"));
  it("only history ticks have no last walk", () =>
    expect(
      progressLine(progressOf(trip([["done", "open"]], { fromHistory: ["s1"] })), now, UTC),
    ).toBe("1 of 2 seen"));
});

const stamp = (t: ReturnType<typeof trip>) => stampOf(t, progressOf(t), now, UTC);

describe("stampOf", () => {
  const fin = { finishedAt: "2026-03-03T10:00:00Z" };
  it("nothing until finished", () => expect(stamp(trip([["done"]]))).toBeUndefined());
  it("finished with skips left", () =>
    expect(
      stamp(trip([["done", "skipped", "skipped", "skipped"]], { ...fin, walkVisits: 2 })),
    ).toEqual({ text: "Finished 3 Mar · over 2 visits", tail: "3 left" }));
  it("one visit is not said", () =>
    expect(stamp(trip([["done", "skipped"]], { ...fin, walkVisits: 1 }))?.text).toBe(
      "Finished 3 Mar",
    ));
  it("an open stop on a finished trip is a new stop", () =>
    expect(stamp(trip([["done", "open", "skipped"]], fin))?.tail).toBe("1 new stop"));
  it("two are plural", () =>
    expect(stamp(trip([["done", "open", "open"]], fin))?.tail).toBe("2 new stops"));
  it("every stop is dated by its last tick", () =>
    expect(
      stamp(
        trip([["done", "done"]], {
          ...fin,
          walkVisits: 3,
          statusAt: { s1: "2026-03-03T10:00:00Z", s2: "2026-04-12T10:00:00Z" },
        }),
      ),
    ).toEqual({ text: "Every stop · 12 Apr · over 3 visits" }));
  it("every stop with no tick time falls back to the finish date", () =>
    expect(stamp(trip([["done"]], fin))?.text).toBe("Every stop · 3 Mar"));
  it("stampText needs only the finish, every stop and the visits", () => {
    expect(stampText({ finishedAt: "2026-03-03T10:00:00Z", visits: 2 }, now, UTC)).toBe(
      "Finished 3 Mar · over 2 visits",
    );
    expect(stampText({ finishedAt: "2026-03-03T10:00:00Z", everyStop: true }, now, UTC)).toBe(
      "Every stop · 3 Mar",
    );
    expect(stampText({ everyStop: true, visits: 3 }, now, UTC)).toBeUndefined();
  });
  it("stampOf says what stampText says", () => {
    const t = trip([["done", "skipped"]], { ...fin, walkVisits: 2 });
    expect(stamp(t)?.text).toBe(stampText({ finishedAt: fin.finishedAt, visits: 2 }, now, UTC));
  });
});

describe("small copy", () => {
  it("been here names the month", () =>
    expect(beenHereLabel("2026-03-14T10:00:00Z", UTC)).toBe("Been here · Mar 2026"));
  it("been here without a date", () => expect(beenHereLabel(undefined)).toBe("Been here"));
  it("earned line names a track's tier", () =>
    expect(
      earnedLine([
        { title: "Unfinished Business", kind: "moment", tier: "none" },
        { title: "Trailhead", kind: "track", tier: "silver" },
      ]),
    ).toBe("Earned here: Unfinished Business · Trailhead Silver"));
  it("nothing earned, nothing said", () => expect(earnedLine([])).toBeUndefined());
  it("recap line", () => {
    expect(finishOnLine({ finishedOn: "2026-03-03", visits: 2, everyStop: false }, now)).toBe(
      "Finished 3 Mar · over 2 visits",
    );
    expect(finishOnLine({ finishedOn: "2026-03-03", visits: 1, everyStop: true }, now)).toBe(
      "Every stop · 3 Mar",
    );
    expect(finishOnLine({ finishedOn: "", visits: 0, everyStop: false }, now)).toBeUndefined();
  });
  it("pick up links to the left view", () => expect(pickUpHref("t1")).toBe("/trips/t1?view=left"));
});

describe("unstampedDays", () => {
  it("nothing left to tick and no finish: every day with stops and no stamp", () =>
    expect(unstampedDays(trip([["done", "skipped"], ["done"]], { completedAt: ["d2"] }))).toEqual([
      "d1",
    ]));
  it("none while a stop is open", () =>
    expect(unstampedDays(trip([["done", "open"]]))).toEqual([]));
  it("none once finished", () =>
    expect(unstampedDays(trip([["done"]], { finishedAt: "2026-03-03T10:00:00Z" }))).toEqual([]));
  it("none on a trip with no stops", () => expect(unstampedDays(trip([[]]))).toEqual([]));
});

describe("finishesTrip", () => {
  it("when the stops marked are the last ones open", () => {
    expect(finishesTrip(trip([["open", "done"], ["open"]]), ["s1", "s3"])).toBe(true);
    expect(finishesTrip(trip([["open", "done"], ["open"]]), ["s1"])).toBe(false);
  });
  it("a skipped stop left behind does not hold it back", () =>
    expect(finishesTrip(trip([["open", "skipped"]]), ["s1"])).toBe(true));
  it("a day skipped whole does", () =>
    expect(finishesTrip(trip([["open"], ["skipped"]]), ["s1"])).toBe(false));
  it("a day already stamped counts as finished, whatever was added since", () =>
    expect(finishesTrip(trip([["open"], ["open"]], { completedAt: ["d2"] }), ["s1"])).toBe(true));
  it("a day with no stops is not asked", () =>
    expect(finishesTrip(trip([["open"], []]), ["s1"])).toBe(true));
  it("reads the marks as shown, not only the server's", () =>
    expect(
      finishesTrip(trip([["open", "open"]]), ["s1"], (id, m) => (id === "s2" ? "done" : m)),
    ).toBe(true));
  it("never for a trip already finished, or one with no stops", () => {
    expect(finishesTrip(trip([["open"]], { finishedAt: "2026-03-03T10:00:00Z" }), ["s1"])).toBe(
      false,
    );
    expect(finishesTrip(trip([[]]), [])).toBe(false);
  });
});

describe("dayIdOfStop", () => {
  it("finds the stop's own day", () => {
    expect(dayIdOfStop(trip([["open"], ["open"]]), "s2")).toBe("d2");
    expect(dayIdOfStop(trip([["open"]]), "nope")).toBeUndefined();
  });
});
