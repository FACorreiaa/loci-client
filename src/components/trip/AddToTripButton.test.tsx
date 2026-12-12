// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  ListTripsResponseSchema,
  TripDraftSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";

const wire = vi.hoisted(() => ({
  calls: [] as { name: string; message: Record<string, unknown> }[],
  trips: [] as unknown[],
  signedIn: true,
}));

vi.mock("~/lib/connect-transport", () => ({
  transport: {
    unary: async (
      method: { name: string; output: never },
      _s: unknown,
      _t: unknown,
      _h: unknown,
      message: Record<string, unknown>,
    ) => {
      wire.calls.push({ name: method.name, message });
      let out: unknown = create(method.output);
      if (method.name === "ListTrips") {
        out = create(ListTripsResponseSchema, { trips: wire.trips as never });
      } else if (method.name === "GetTrip" || method.name === "AddStop") {
        out = wire.trips[0];
      }
      return {
        stream: false,
        method,
        header: new Headers(),
        trailer: new Headers(),
        message: out,
      };
    },
  },
}));
vi.mock("~/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: () => wire.signedIn }),
}));

import { tripKeys } from "~/lib/api/trips";
import type { POI } from "~/lib/api/types";
import AddToTripButton from "./AddToTripButton";

const draft = (id: string, extra: Record<string, unknown> = {}) =>
  create(TripDraftSchema, {
    id,
    title: id,
    version: 1n,
    days: [{ id: `${id}-d1`, dayNumber: 1 }],
    updatedAt: timestampFromDate(new Date("2026-12-01T10:00:00Z")),
    ...extra,
  });

const saved = (d: string) => ({ savedAt: timestampFromDate(new Date(d)) });

const poi = { id: "p1", name: "Alfama", category: "area", latitude: 38.7, longitude: -9.1 } as POI;

// Along one street in Lisbon: the place sits between Sé and Castelo.
const lisbon = (id: string, lat: number, i: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  orderIndex: i,
  latitude: lat,
  longitude: -9.1,
  ...extra,
});

let host: HTMLDivElement;
let dispose: () => void;
let qc: QueryClient;

const mount = () => {
  dispose = render(
    () => (
      <QueryClientProvider client={qc}>
        <AddToTripButton poi={poi} />
      </QueryClientProvider>
    ),
    host,
  );
};
const tick = () => new Promise((r) => setTimeout(r, 20));
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
const names = () => wire.calls.map((c) => c.name);
const dayOptions = () =>
  [...host.querySelectorAll("select")[1].querySelectorAll("option")].map((o) => o.textContent);
const added = () => wire.calls.find((c) => c.name === "AddStop")!.message;

// The picker is a lazy chunk. Load its module once up front, so the short
// ticks below wait on the component, not on the test runner compiling it.
beforeAll(async () => {
  await import("./AddToTripPicker");
});

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  wire.calls = [];
  wire.trips = [];
  wire.signedIn = true;
});
afterEach(() => {
  dispose();
  host.remove();
});

describe("AddToTripButton", () => {
  it("renders nothing when signed out", async () => {
    wire.signedIn = false;
    mount();
    await tick();
    expect(button("Add to trip")).toBeUndefined();
    expect(wire.calls).toEqual([]);
  });

  it("does not fetch trips until opened", async () => {
    wire.trips = [draft("t1")];
    mount();
    await tick();
    expect(names()).not.toContain("ListTrips");
    button("Add to trip")!.click();
    await tick();
    expect(names()).toContain("ListTrips");
  });

  it("lists kept trips first and excludes member trips", async () => {
    wire.trips = [
      draft("draft-new", { updatedAt: timestampFromDate(new Date("2026-12-02T10:00:00Z")) }),
      draft("kept-old", saved("2026-11-01T10:00:00Z")),
      draft("kept-new", saved("2026-11-20T10:00:00Z")),
      draft("theirs", { owner: { id: "someone-else", username: "sam" } }),
    ];
    mount();
    button("Add to trip")!.click();
    await tick();
    const list = wire.calls.find((c) => c.name === "ListTrips")!;
    expect(list.message.includeMember).toBe(false);
    const options = [...host.querySelectorAll("select")[0].querySelectorAll("option")].map(
      (o) => o.textContent,
    );
    expect(options).toEqual(["kept-new", "kept-old", "draft-new"]);
  });

  it("invalidates lists after adding", async () => {
    wire.trips = [draft("t1")];
    mount();
    button("Add to trip")!.click();
    await tick();
    const spy = vi.spyOn(qc, "invalidateQueries");
    button("Add to this day")!.click();
    await tick();
    expect(names()).toEqual(expect.arrayContaining(["GetTrip", "AddStop"]));
    expect(spy).toHaveBeenCalledWith({ queryKey: tripKeys.list() });
    expect(host.textContent).toContain("Added to Day 1");
  });

  describe("where the place goes", () => {
    const days = [
      {
        id: "d1",
        dayNumber: 1,
        stops: [lisbon("Sé", 38.69, 0), lisbon("Castelo", 38.71, 1)],
      },
      { id: "d2", dayNumber: 2, stops: [lisbon("Belém", 38.75, 0)] },
      { id: "d3", dayNumber: 3 },
    ];

    it("shows what the place adds to each day's walk, nothing where it cannot tell", async () => {
      wire.trips = [draft("t1", { days })];
      mount();
      button("Add to trip")!.click();
      await tick();
      expect(dayOptions()).toEqual([
        "Day 1 · adds ~1 min walk",
        expect.stringMatching(/^Day 2 · adds ~\d+ min walk$/),
        "Day 3",
      ]);
    });

    it("adds it after the stop where it costs least, with its own position", async () => {
      wire.trips = [draft("t1", { days })];
      mount();
      button("Add to trip")!.click();
      await tick();
      button("Add to this day")!.click();
      await tick();
      expect(added()).toMatchObject({ dayId: "d1", afterStopId: "Sé", baseVersion: 1n });
      expect(added().stop).toMatchObject({ latitude: 38.7, longitude: -9.1 });
      expect(host.textContent).toContain("Added to Day 1, after Sé");
    });

    it("leaves out stops already done", async () => {
      const done = [
        { ...days[0], stops: [lisbon("Sé", 38.69, 0, { status: 2 }), lisbon("Castelo", 38.71, 1)] },
      ];
      wire.trips = [draft("t1", { days: done })];
      mount();
      button("Add to trip")!.click();
      await tick();
      button("Add to this day")!.click();
      await tick();
      expect(added().afterStopId).toBe("Castelo");
    });

    it("appends on a day with no position to go by", async () => {
      wire.trips = [draft("t1", { days: [days[2]] })];
      mount();
      button("Add to trip")!.click();
      await tick();
      button("Add to this day")!.click();
      await tick();
      expect(added().afterStopId).toBeUndefined();
      expect(host.textContent).toContain("Added to Day 3");
    });

    it("on a trip across cities, offers the day the place costs least first", async () => {
      wire.trips = [
        draft("t1", {
          days: [{ ...days[1], id: "porto", stops: [lisbon("Ribeira", 41.14, 0)] }, days[0]],
          cities: [{ cityName: "Porto" }, { cityName: "Lisbon" }],
        }),
      ];
      mount();
      button("Add to trip")!.click();
      await tick();
      expect(host.querySelectorAll("select")[1].value).toBe("d1");
    });
  });
});
