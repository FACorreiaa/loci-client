// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// The server's switch, as a signal a test can flip.
vi.mock("~/lib/api/entitlements", async () => {
  const { createSignal } = await import("solid-js");
  const [on, setOn] = createSignal(true);
  return {
    useFixMyDay: () => () => on(),
    noteFixMyDayOff: () => false,
    setOn,
  };
});

vi.mock("~/contexts/AuthContext", () => ({ useAuth: () => ({ user: () => undefined }) }));
vi.mock("~/lib/api/gamification", () => ({ useMarkStop: () => ({ mutate: vi.fn() }) }));

// The band's wiring: what the chips flush and drop, and what they send.
const wire = vi.hoisted(() => ({
  order: [] as string[],
  may: [] as (() => boolean)[],
}));
vi.mock("~/components/liveday/trip-marks", async (orig) => ({
  ...(await orig<typeof import("~/components/liveday/trip-marks")>()),
  createTripMarks: (o: { may: () => boolean }) => {
    wire.may.push(o.may);
    return {
      flush: async () => {
        wire.order.push("flush");
      },
      drop: (ids: string[]) => {
        wire.order.push(`drop:${ids.join(",")}`);
      },
    };
  },
}));
vi.mock("~/lib/api/fix-day", async (orig) => {
  const real = await orig<typeof import("~/lib/api/fix-day")>();
  const { create } = await import("@bufbuild/protobuf");
  const { FixChangeKind, FixDayResponseSchema } =
    await import("@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js");
  return {
    ...real,
    fixDayApi: {
      fixDay: async () => {
        wire.order.push("fixDay");
        return create(FixDayResponseSchema, {
          priorVersion: 1n,
          appliedVersion: 2n,
          summary: "Moved your afternoon.",
          changes: [{ kind: FixChangeKind.RETIMED, stopId: "s2", why: "Later." }],
        });
      },
    },
  };
});

import { TripPace } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createComponent, flush } from "solid-js";
import { render } from "@solidjs/web";
import * as entitlements from "~/lib/api/entitlements";
import type { Trip, TripStop } from "~/lib/api/trips";
import { todayOf } from "~/lib/dashboard/today";
import TodayBand from "./TodayBand";

const setOn = (entitlements as unknown as { setOn: (v: boolean) => void }).setOn;

const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const stop = (id: string, orderIndex: number, mark?: TripStop["mark"]) =>
  ({
    id,
    poiId: "",
    name: `Stop ${id}`,
    notes: "",
    orderIndex,
    startMinute: 600,
    mark,
  }) as TripStop;

const tripWith = (
  o: {
    travelDay?: boolean;
    owner?: string;
    viewerRole?: Trip["viewerRole"];
    stops?: TripStop[];
  } = {},
): Trip => ({
  id: "t1",
  userId: "u1",
  cityName: "Lisbon",
  title: "Lisbon",
  constraints: { pace: TripPace.UNSPECIFIED, interests: [] },
  stays: [],
  flights: [],
  days: [
    {
      id: "d1",
      dayNumber: 1,
      date: localDate(new Date()),
      travelDay: o.travelDay,
      stops: o.stops ?? [stop("s1", 0), stop("s2", 1)],
    },
  ],
  owner: o.owner
    ? { id: o.owner, username: "x", displayName: "X", avatarUrl: "", homeCity: "" }
    : undefined,
  viewerRole: o.viewerRole,
  version: 1n,
  createdAt: "",
  updatedAt: "",
});

let host: HTMLElement | undefined;
let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  host?.remove();
  host = undefined;
  dispose = undefined;
  setOn(true);
  wire.order = [];
  wire.may = [];
});

const mount = (trip: Trip) => {
  host = document.createElement("div");
  document.body.appendChild(host);
  const qc = new QueryClient();
  const today = todayOf(trip, new Date())!;
  dispose = render(
    () =>
      createComponent(QueryClientProvider, {
        client: qc,
        get children() {
          return createComponent(TodayBand, { today });
        },
      }),
    host,
  );
  flush();
};

const chips = () => host!.querySelector('[data-testid="fix-chips"]');

/** Lets the chips' own download and any run settle. */
const settleAll = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 0));
    flush();
  }
};

describe("TodayBand chips", () => {
  it("shows chips for the owner on today's day", async () => {
    mount(tripWith());
    await vi.waitFor(() => expect(chips()).not.toBeNull());
    expect(host!.querySelector('[data-testid="fix-chip-raining"]')).not.toBeNull();
  });

  it.each(["switch off", "travel day", "not the owner", "a co-planner"])(
    "no chips: %s",
    async (why) => {
      if (why === "switch off") setOn(false);
      mount(
        tripWith({
          travelDay: why === "travel day" ? true : undefined,
          owner: why === "not the owner" || why === "a co-planner" ? "someone-else" : undefined,
          viewerRole: why === "a co-planner" ? "co_planner" : undefined,
        }),
      );
      await settleAll();
      expect(chips()).toBeNull();
      // No ticks are built, so none are kept or sent from the band.
      expect(wire.may).toHaveLength(0);
    },
  );

  it("a tap flushes the kept ticks, then fixes, then drops the changed stops' ticks", async () => {
    mount(tripWith());
    await vi.waitFor(() => expect(chips()).not.toBeNull());
    expect(wire.may[0]?.()).toBe(true);
    host!.querySelector<HTMLElement>('[data-testid="fix-chip-raining"]')!.click();
    await vi.waitFor(() =>
      expect(host!.querySelector('[data-testid="fix-result"]')).not.toBeNull(),
    );
    expect(wire.order).toEqual(["flush", "fixDay", "drop:s2"]);
  });

  it("the marks may send only while the switch is on", async () => {
    mount(tripWith());
    await vi.waitFor(() => expect(chips()).not.toBeNull());
    setOn(false);
    flush();
    expect(wire.may[0]?.()).toBe(false);
  });
});

describe("TodayBand next", () => {
  it("names the first open stop, never a done one", () => {
    mount(tripWith({ stops: [stop("s1", 0, "done"), stop("s2", 1)] }));
    expect(host!.textContent).toContain("Stop s2");
    expect(host!.textContent).not.toContain("Nothing planned today yet.");
  });

  it("says nothing is planned only when the day has no stops", () => {
    mount(tripWith({ stops: [] }));
    expect(host!.textContent).toContain("Nothing planned today yet.");
  });

  it("shows neither when every stop is done", () => {
    mount(tripWith({ stops: [stop("s1", 0, "done")] }));
    expect(host!.textContent).not.toContain("Nothing planned today yet.");
    expect(host!.textContent).not.toContain("Next");
  });
});
