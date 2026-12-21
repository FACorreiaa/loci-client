// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Trip } from "~/lib/api/trips";
import type { NextTrip } from "~/lib/dashboard/next-trip";

vi.mock("./NextTripWeather", () => ({ default: () => null }));

import NextTripBand from "./NextTripBand";

const tripWith = (marks: string[]): Trip =>
  ({
    id: "t1",
    title: "Lisbon weekend",
    cityName: "Lisbon",
    days: [{ id: "d1", dayNumber: 1, stops: marks.map((mark, i) => ({ id: `s${i}`, mark })) }],
  }) as unknown as Trip;

let host: HTMLDivElement;
let dispose: () => void;
const mount = (next: NextTrip) => {
  dispose = render(() => <NextTripBand next={next} />, host);
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose();
  host.remove();
});

describe("NextTripBand", () => {
  it("a pick-up says how many are left and links into the walk", () => {
    mount({
      kind: "pick-up",
      trip: tripWith(["done", "open", "skipped", "open", "open", "open"]),
    });
    expect(host.textContent).toContain("5 left");
    const link = host.querySelector("a")!;
    expect(link.textContent).toContain("Pick up where you left off");
    expect(link.getAttribute("href")).toBe("/trips/t1?view=left");
  });

  it("the other kinds still say Open and link to the trip", () => {
    mount({ kind: "latest-kept", trip: tripWith(["done", "open"]) });
    expect(host.querySelector("a")!.getAttribute("href")).toBe("/trips/t1");
    expect(host.textContent).not.toContain("left");
  });
});
