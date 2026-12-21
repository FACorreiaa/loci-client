import { describe, expect, it } from "vite-plus/test";
import type { Trip } from "@/lib/api/trips";
import { withStopMark } from "@/lib/trips/live-day-host";
import {
  chooseLeftoverCity,
  comeBackIds,
  leftoverCities,
  firstDayOfCity,
  leftoverEnd,
  leftoverOrder,
  leftoverOrderPlan,
  leftoverStatus,
  leftoverStops,
  leftoversDayOf,
  type LeftoverStop,
} from "./leftovers";

const stop = (
  id: string,
  orderIndex: number,
  mark: string | undefined,
  lat?: number,
  lon?: number,
) => ({
  id,
  poiId: "",
  orderIndex,
  name: id.toUpperCase(),
  notes: "",
  mark,
  latitude: lat,
  longitude: lon,
});

const t = {
  id: "t1",
  title: "Portugal",
  cityName: "Lisbon",
  version: 3n,
  days: [
    {
      id: "d1",
      dayNumber: 1,
      stops: [
        stop("a", 0, undefined, 38.72, -9.14),
        stop("b", 1, "done", 38.73, -9.15),
        stop("c", 2, "skipped", 38.71, -9.13),
      ],
    },
    {
      id: "d2",
      dayNumber: 2,
      cityName: "Porto",
      stops: [stop("d", 0, undefined, 41.15, -8.61), stop("e", 1, "skipped")],
    },
    { id: "d3", dayNumber: 3, stops: [stop("f", 0, undefined, 38.7, -9.2)] },
  ],
  stays: [],
} as unknown as Trip;

describe("leftoverStops", () => {
  it("takes open and skipped, in trip order, with each stop's own day", () =>
    expect(leftoverStops(t).map((s) => [s.id, s.dayId, s.cityKey, s.skipped])).toEqual([
      ["a", "d1", "lisbon", false],
      ["c", "d1", "lisbon", true],
      ["d", "d2", "porto", false],
      ["e", "d2", "porto", true],
      ["f", "d3", "lisbon", false],
    ]));
  it("orders a day by orderIndex, not array position", () => {
    const shuffled = { ...t, days: t.days.map((d) => ({ ...d, stops: [...d.stops].reverse() })) };
    expect(leftoverStops(shuffled).map((s) => s.id)).toEqual(["a", "c", "d", "e", "f"]);
  });
  it("a day with no city is keyed by the empty string and named for the trip", () => {
    const bare: Trip = { ...t, cityName: "", days: t.days.slice(0, 1) };
    expect(leftoverStops(bare)[0]).toMatchObject({ cityKey: "", cityName: "Portugal" });
  });
});

it("cities keep trip order and count their leftovers", () =>
  expect(leftoverCities(leftoverStops(t))).toEqual([
    { key: "lisbon", name: "Lisbon", count: 3 },
    { key: "porto", name: "Porto", count: 2 },
  ]));

describe("chooseLeftoverCity", () => {
  const left = leftoverStops(t);
  it("first city in trip order with no fix", () => expect(chooseLeftoverCity(left)).toBe("lisbon"));
  it("the nearest leftover's city when the fix is within 30 km", () =>
    expect(chooseLeftoverCity(left, { fix: { latitude: 41.16, longitude: -8.6 } })).toBe("porto"));
  it("a fix more than 30 km from every leftover changes nothing", () =>
    expect(chooseLeftoverCity(left, { fix: { latitude: 40.2, longitude: -8.4 } })).toBe("lisbon"));
  it("an asked city with leftovers wins over the fix", () =>
    expect(
      chooseLeftoverCity(left, { asked: "lisbon", fix: { latitude: 41.16, longitude: -8.6 } }),
    ).toBe("lisbon"));
  it("an asked city with none left is ignored", () =>
    expect(chooseLeftoverCity(left, { asked: "faro" })).toBe("lisbon"));
  it("the empty key can be asked for", () => {
    const l: LeftoverStop[] = [
      { id: "x", dayId: "d", cityKey: "a", cityName: "A", skipped: false },
      { id: "y", dayId: "d", cityKey: "", cityName: "T", skipped: false },
    ];
    expect(chooseLeftoverCity(l, { asked: "" })).toBe("");
  });
  it("nothing left, no city", () => expect(chooseLeftoverCity([])).toBeUndefined());
});

it("the come-back set is the city's skipped stops", () =>
  expect([...comeBackIds(leftoverStops(t), "lisbon")]).toEqual(["c"]));

describe("leftoverOrderPlan and leftoverOrder", () => {
  const left = leftoverStops(t);
  it("asks for the city's placed stops, none fixed, from the origin", () => {
    const plan = leftoverOrderPlan(left, "lisbon", { latitude: 38.7, longitude: -9.1 });
    expect(plan.tripOrder).toEqual(["a", "c", "f"]);
    expect(plan.request?.points.map((p) => [p.id, p.fixed])).toEqual([
      ["a", false],
      ["c", false],
      ["f", false],
    ]);
    expect(plan.request?.origin).toEqual({ latitude: 38.7, longitude: -9.1 });
  });
  it("one placed stop asks nothing", () =>
    expect(leftoverOrderPlan(left, "porto").request).toBeUndefined());
  const many = Array.from({ length: 30 }, (_, i): LeftoverStop => ({
    id: `s${i}`,
    dayId: "d1",
    cityKey: "x",
    cityName: "X",
    skipped: false,
    position: { latitude: 38 + i * 0.01, longitude: -9 },
  }));
  it("more than 25 sends the 25 nearest the origin", () => {
    const plan = leftoverOrderPlan(many, "x", { latitude: 38.3, longitude: -9 });
    expect(plan.request?.points).toHaveLength(25);
    expect(plan.request?.points.some((p) => p.id === "s0")).toBe(false);
    expect(plan.tripOrder).toHaveLength(30);
  });
  it("more than 25 with no origin sends the first 25 in trip order", () => {
    const plan = leftoverOrderPlan(many, "x");
    expect(plan.request?.points.map((p) => p.id)).toEqual(many.slice(0, 25).map((s) => s.id));
  });
  it("the answer leads and the rest follow in trip order", () => {
    const plan = leftoverOrderPlan(left, "lisbon");
    expect(
      leftoverOrder(plan, { orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 }),
    ).toEqual(["f", "a", "c"]);
  });
  it("stops not asked about follow the answer", () => {
    const plan = leftoverOrderPlan(many, "x", { latitude: 38.3, longitude: -9 });
    const ids = plan.request!.points.map((p) => p.id).reverse();
    const order = leftoverOrder(plan, { orderedIds: ids, beforeMeters: 2, afterMeters: 1 });
    expect(order.slice(0, 25)).toEqual(ids);
    expect(order.slice(25)).toEqual(plan.tripOrder.filter((id) => !ids.includes(id)));
  });
  it("no answer, or one that is not the same stops, is trip order", () => {
    const plan = leftoverOrderPlan(left, "lisbon");
    expect(leftoverOrder(plan)).toEqual(["a", "c", "f"]);
    expect(
      leftoverOrder(plan, { orderedIds: ["f", "a"], beforeMeters: 0, afterMeters: 0 }),
    ).toEqual(["a", "c", "f"]);
    expect(
      leftoverOrder(plan, { orderedIds: ["f", "a", "zz"], beforeMeters: 0, afterMeters: 0 }),
    ).toEqual(["a", "c", "f"]);
    expect(
      leftoverOrder(plan, { orderedIds: ["f", "a", "a"], beforeMeters: 0, afterMeters: 0 }),
    ).toEqual(["a", "c", "f"]);
  });
  it("an unplaced stop follows the ordered ones", () => {
    const plan = leftoverOrderPlan(left, "porto");
    expect(leftoverOrder(plan)).toEqual(["d", "e"]);
  });
});

describe("leftoversDayOf", () => {
  it("is a day of the session's stops, in its order, under the left: id", () => {
    const day = leftoversDayOf(t, { cityKey: "lisbon", order: ["f", "a", "c"] });
    expect(day).toMatchObject({ tripId: t.id, dayId: "left:lisbon", city: "Lisbon" });
    expect(day?.stops.map((s) => [s.id, s.status])).toEqual([
      ["f", "open"],
      ["a", "open"],
      ["c", "skipped"],
    ]);
  });
  it("keeps a stop that was ticked done since the walk opened", () => {
    const later = withStopMark(t, "a", "done");
    expect(
      leftoversDayOf(later, { cityKey: "lisbon", order: ["f", "a", "c"] })?.stops.map(
        (s) => s.status,
      ),
    ).toEqual(["open", "done", "skipped"]);
  });
  it("drops a stop that left the trip, without failing", () => {
    const edited = {
      ...t,
      days: t.days.map((d) => ({ ...d, stops: d.stops.filter((s) => s.id !== "a") })),
    };
    expect(
      leftoversDayOf(edited, { cityKey: "lisbon", order: ["f", "a", "c"] })?.stops.map((s) => s.id),
    ).toEqual(["f", "c"]);
  });
  it("carries the stay in that city as the hotel", () => {
    const stayed = {
      ...t,
      stays: [{ cityName: "Lisbon", name: "Casa", latitude: 38.71, longitude: -9.14 }],
    } as Trip;
    expect(leftoversDayOf(stayed, { cityKey: "lisbon", order: ["a"] })?.hotel?.name).toBe("Casa");
    expect(leftoversDayOf(stayed, { cityKey: "porto", order: ["d"] })?.hotel).toBeUndefined();
  });
  it("has no day for a city the trip does not have", () =>
    expect(leftoversDayOf(t, { cityKey: "faro", order: [] })).toBeUndefined());
});

describe("leftoverStatus", () => {
  it("a come-back stop shows open", () =>
    expect(leftoverStatus("skipped", true, false)).toBe("open"));
  it("until Not now folds it", () => expect(leftoverStatus("skipped", true, true)).toBe("skipped"));
  it("done stays done", () => expect(leftoverStatus("done", true, false)).toBe("done"));
  it("a stop skipped in this walk stays skipped", () =>
    expect(leftoverStatus("skipped", false, false)).toBe("skipped"));
});

describe("firstDayOfCity", () => {
  it("is the first day whose city is the walk's", () => {
    const trip = {
      title: "T",
      cityName: "Lisbon",
      days: [
        { id: "d1", stops: [] },
        { id: "d2", cityName: "Porto", stops: [] },
        { id: "d3", stops: [] },
      ],
    } as unknown as Parameters<typeof firstDayOfCity>[0];
    expect(firstDayOfCity(trip, "lisbon")?.id).toBe("d1");
    expect(firstDayOfCity(trip, "porto")?.id).toBe("d2");
    expect(firstDayOfCity(trip, "faro")).toBeUndefined();
  });
});

describe("leftoverEnd", () => {
  it("nothing for no statuses: that is not All seen", () =>
    expect(leftoverEnd({ cityName: "Lisbon", statuses: [], others: [] })).toBeUndefined());
  it("nothing while a stop is open", () =>
    expect(
      leftoverEnd({ cityName: "Lisbon", statuses: ["open", "done"], others: [] }),
    ).toBeUndefined());
  it("all seen, and the next city", () =>
    expect(
      leftoverEnd({
        cityName: "Lisbon",
        statuses: ["done", "done"],
        others: [{ key: "porto", name: "Porto", count: 3 }],
      }),
    ).toEqual({ title: "All seen in Lisbon", next: { key: "porto", name: "Porto", count: 3 } }));
  it("some left for another time", () =>
    expect(leftoverEnd({ cityName: "Lisbon", statuses: ["done", "skipped"], others: [] })).toEqual({
      title: "Done for now in Lisbon",
    }));
});
