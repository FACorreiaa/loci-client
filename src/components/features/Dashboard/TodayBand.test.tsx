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

const tripWith = (o: { travelDay?: boolean; owner?: string; stops?: TripStop[] } = {}): Trip => ({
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

describe("TodayBand chips", () => {
  it("shows chips for the owner on today's day", () => {
    mount(tripWith());
    expect(chips()).not.toBeNull();
    expect(host!.querySelector('[data-testid="fix-chip-raining"]')).not.toBeNull();
  });

  it.each(["switch off", "travel day", "not the owner"])("no chips: %s", (why) => {
    if (why === "switch off") setOn(false);
    mount(
      tripWith({
        travelDay: why === "travel day" ? true : undefined,
        owner: why === "not the owner" ? "someone-else" : undefined,
      }),
    );
    expect(chips()).toBeNull();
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
