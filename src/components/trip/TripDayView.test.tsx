// @vitest-environment happy-dom
import { Errored, flush } from "solid-js";
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { LiveDayProps } from "~/components/liveday/types";
import TripDayView from "./TripDayView";

const MISSING = new TypeError("Failed to fetch dynamically imported module: /assets/x.js");

let host: HTMLDivElement;
let dispose: () => void;
const onOverview = vi.fn();
const text = () => host.textContent ?? "";
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
const broken = () => {
  throw new Error("a bug");
};
const mount = (load: () => Promise<unknown>) => {
  dispose = render(
    () => (
      <Errored fallback={<p>The whole page failed</p>}>
        <TripDayView
          {...({ dayId: "d1" } as LiveDayProps)}
          onOverview={onOverview}
          load={load as never}
        />
      </Errored>
    ),
    host,
  );
};

beforeEach(() => {
  onOverview.mockClear();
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

describe("TripDayView", () => {
  it("keeps the page when the day's code does not arrive, with the way to Overview", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(MISSING)
      .mockResolvedValue({ default: () => <p>The day</p> });
    mount(load);
    await vi.waitFor(() => expect(text()).toContain("Couldn't load the day."));
    button("Show the overview").click();
    expect(onOverview).toHaveBeenCalledTimes(1);

    button("Try again").click();
    flush();
    await vi.waitFor(() => expect(text()).toBe("The day"));
  });

  it("leaves a fault inside the day to the page's own boundary", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mount(() => Promise.resolve({ default: broken }));
    await vi.waitFor(() => expect(text()).toBe("The whole page failed"));
  });

  it("hands fixPreset through to the live day", async () => {
    const seen = vi.fn();
    const load = async () => ({
      default: (p: LiveDayProps) => {
        seen(p.fixPreset);
        return <p>The day</p>;
      },
    });
    dispose = render(
      () => (
        <TripDayView
          {...({ dayId: "d1", fixPreset: { chip: "closed", stopId: "s2" } } as LiveDayProps)}
          load={load}
        />
      ),
      host,
    );
    await vi.waitFor(() => expect(text()).toBe("The day"));
    expect(seen).toHaveBeenCalledWith({ chip: "closed", stopId: "s2" });
  });
});
