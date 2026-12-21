// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { create } from "@bufbuild/protobuf";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  DaysCardSchema,
  RecapCardSchema,
  RecapSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/recap/recap_pb.js";

const h = vi.hoisted(() => ({ shown: true }));
vi.mock("~/lib/api/entitlements", async (orig) => ({
  ...(await orig<typeof import("~/lib/api/entitlements")>()),
  useTripStampShown: () => () => h.shown,
}));

import { RecapCardView } from "./RecapCards";

let host: HTMLDivElement;
let dispose: (() => void) | undefined;

const mount = (days: Parameters<typeof create<typeof DaysCardSchema>>[1]) => {
  dispose?.();
  const card = create(RecapCardSchema, {
    card: { case: "days", value: create(DaysCardSchema, days) },
  });
  dispose = render(() => <RecapCardView recap={create(RecapSchema, {})} card={card} />, host);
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

describe("recap days card", () => {
  it("the days card says when the trip was finished", () => {
    h.shown = true;
    mount({
      daysTotal: 3,
      daysCompleted: 3,
      headline: "Every day walked",
      finishedOn: "2026-03-03",
      visits: 2,
      everyStop: false,
    });
    expect(host.textContent).toContain("Finished 3 Mar · over 2 visits");
  });
  it("an old server's card, or the switch off, adds no line", () => {
    h.shown = true;
    mount({
      daysTotal: 3,
      daysCompleted: 3,
      headline: "Every day walked",
      finishedOn: "",
      visits: 0,
      everyStop: false,
    });
    expect(host.querySelector("[data-testid=recap-finish]")).toBeNull();
    h.shown = false;
    mount({
      daysTotal: 3,
      daysCompleted: 3,
      headline: "x",
      finishedOn: "2026-03-03",
      visits: 2,
      everyStop: false,
    });
    expect(host.querySelector("[data-testid=recap-finish]")).toBeNull();
  });
});
