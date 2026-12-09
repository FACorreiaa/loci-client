// @vitest-environment happy-dom
import { Errored, flush } from "solid-js";
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("~/lib/logger", () => ({
  logger: { error: () => {}, warn: () => {}, info: () => {}, debug: () => {} },
}));

import type { TripPage } from "./TripOverview";
import TripOverviewView from "./TripOverviewView";

const MISSING = new TypeError("Failed to fetch dynamically imported module: /assets/x.js");

let host: HTMLDivElement;
let dispose: () => void;
const onDay = vi.fn();
const text = () => host.textContent ?? "";
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
const broken = () => {
  throw new Error("a bug");
};
const mount = (load: () => Promise<never>) => {
  const page = { hasDay: () => true, onDay } as unknown as TripPage;
  dispose = render(
    () => (
      <Errored fallback={<p>The whole page failed</p>}>
        <TripOverviewView page={page} load={load} />
      </Errored>
    ),
    host,
  );
};

beforeEach(() => {
  onDay.mockClear();
  // Offline: the one case where a missing chunk is not answered by a reload.
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose();
  host.remove();
  vi.restoreAllMocks();
});

describe("TripOverviewView", () => {
  it("keeps the way back to the day when the download fails, and tries again", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(MISSING)
      .mockResolvedValue({ default: () => <p>The overview</p> });
    mount(load as never);
    await vi.waitFor(() => expect(text()).toContain("Couldn't load the overview."));
    host.querySelector<HTMLElement>('[data-testid="trip-view-day"]')!.click();
    expect(onDay).toHaveBeenCalledTimes(1);

    button("Try again").click();
    flush();
    await vi.waitFor(() => expect(text()).toBe("The overview"));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("leaves a fault inside Overview to the page's own boundary", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mount(vi.fn().mockResolvedValue({ default: broken }) as never);
    await vi.waitFor(() => expect(text()).toBe("The whole page failed"));
  });
});
