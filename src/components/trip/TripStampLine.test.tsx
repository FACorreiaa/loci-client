// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const h = vi.hoisted(() => ({ shown: true }));
vi.mock("~/lib/api/entitlements", async (orig) => ({
  ...(await orig<typeof import("~/lib/api/entitlements")>()),
  useTripStampShown: () => () => h.shown,
}));

import TripStampLine from "./TripStampLine";

let host: HTMLDivElement;
let dispose: (() => void) | undefined;

const mount = (props: Parameters<typeof TripStampLine>[0]) => {
  dispose?.();
  dispose = render(() => <TripStampLine {...props} />, host);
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

describe("TripStampLine", () => {
  it("draws the stamp from the three facts alone", () => {
    h.shown = true;
    mount({ finishedAt: "2026-03-03T12:00:00Z", visits: 2 });
    expect(host.querySelector("[data-testid=trip-stamp]")?.textContent).toMatch(
      /^Finished \d Mar · over 2 visits$/,
    );
  });
  it("every stop", () => {
    h.shown = true;
    mount({ finishedAt: "2026-03-03T12:00:00Z", everyStop: true });
    expect(host.querySelector("[data-testid=trip-stamp]")?.textContent).toMatch(
      /^Every stop · \d Mar$/,
    );
  });
  it("nothing without a finish, and nothing when it is not to be shown", () => {
    h.shown = true;
    mount({ everyStop: true, visits: 3 });
    expect(host.children).toHaveLength(0);
    h.shown = false;
    mount({ finishedAt: "2026-03-03T12:00:00Z" });
    expect(host.children).toHaveLength(0);
  });
});
