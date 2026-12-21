// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Trip } from "~/lib/api/trips";

const h = vi.hoisted(() => ({ shown: true }));
vi.mock("~/lib/api/entitlements", async (orig) => ({
  ...(await orig<typeof import("~/lib/api/entitlements")>()),
  useTripStampShown: () => () => h.shown,
}));
vi.mock("~/components/features/Globe/TripGlobe", () => ({ default: () => null }));
vi.mock("~/components/itinerary/LazyCheck", () => ({
  CheckSourceNote: () => null,
  CheckStamp: () => null,
  DayVerdictLine: () => null,
}));

import SharedTripView from "./SharedTripView";

let host: HTMLDivElement;
let dispose: (() => void) | undefined;

const tripWith = (o: {
  finishedAt?: string;
  walkVisits?: number;
  marks: ("open" | "done" | "skipped")[];
}): Trip =>
  ({
    id: "t1",
    title: "Lisbon",
    cityName: "Lisbon",
    days: [
      {
        id: "d1",
        dayNumber: 1,
        stops: o.marks.map((mark, i) => ({
          id: `s${i}`,
          name: `Stop ${i}`,
          notes: "",
          orderIndex: i,
          mark,
          statusAt: mark === "done" ? "2026-03-03T10:00:00Z" : undefined,
        })),
      },
    ],
    finishedAt: o.finishedAt,
    walkVisits: o.walkVisits,
  }) as unknown as Trip;

const mount = (trip: Trip) => {
  dispose?.();
  dispose = render(() => <SharedTripView trip={trip} />, host);
  flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  vi.useRealTimers();
});

describe("SharedTripView stamp", () => {
  it("a finished trip carries its stamp line, and nothing else about progress", () => {
    h.shown = true;
    mount(
      tripWith({ finishedAt: "2026-03-03T12:00:00Z", walkVisits: 2, marks: ["done", "skipped"] }),
    );
    expect(host.querySelector("[data-testid=trip-stamp]")?.textContent).toMatch(
      /^Finished \d Mar · over 2 visits$/,
    );
    expect(host.textContent).not.toContain("left");
    expect(host.textContent).not.toContain("Pick up");
    expect(host.textContent).not.toContain("seen");
  });
  it("an unfinished trip has no stamp", () => {
    h.shown = true;
    mount(tripWith({ marks: ["done", "open"] }));
    expect(host.querySelector("[data-testid=trip-stamp]")).toBeNull();
  });
  it("no stamp when it is not to be shown", () => {
    h.shown = false;
    mount(tripWith({ finishedAt: "2026-03-03T12:00:00Z", marks: ["done"] }));
    expect(host.querySelector("[data-testid=trip-stamp]")).toBeNull();
  });
});
