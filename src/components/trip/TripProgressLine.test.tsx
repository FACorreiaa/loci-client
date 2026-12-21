// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import TripProgressLine from "./TripProgressLine";

let host: HTMLDivElement;
let dispose: (() => void) | undefined;

const mount = (props: Parameters<typeof TripProgressLine>[0]) => {
  dispose?.();
  dispose = render(() => <TripProgressLine {...props} />, host);
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

describe("TripProgressLine", () => {
  it("draws nothing with nothing to say", () => {
    mount({ left: 3 });
    expect(host.querySelector("[data-testid=trip-progress]")).toBeNull();
  });
  it("under way: the count, the last walk and the Pick up button", () => {
    const onPickUp = vi.fn();
    mount({ line: "7 of 12 seen · last walked 3 Mar", left: 5, onPickUp });
    expect(host.textContent).toContain("7 of 12 seen · last walked 3 Mar");
    const button = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Pick up where you left off"),
    )!;
    button.click();
    expect(onPickUp).toHaveBeenCalledTimes(1);
  });
  it("no Pick up with nothing left, or for someone who cannot walk it", () => {
    mount({ line: "12 of 12 seen", left: 0, onPickUp: vi.fn() });
    expect(host.querySelector("button")).toBeNull();
    mount({ line: "7 of 12 seen", left: 5 });
    expect(host.querySelector("button")).toBeNull();
  });
  it("finished: the stamp, what is left, and a short Pick up", () => {
    mount({
      stamp: { text: "Finished 3 Mar · over 2 visits", tail: "3 left" },
      left: 3,
      onPickUp: vi.fn(),
    });
    expect(host.querySelector("[data-testid=trip-stamp]")?.textContent).toBe(
      "Finished 3 Mar · over 2 visits",
    );
    expect(host.textContent).toContain("3 left");
    expect(
      [...host.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Pick up"),
    ).toBe(true);
  });
  it("the stamp replaces the count line", () => {
    mount({
      line: "12 of 12 seen",
      stamp: { text: "Every stop · 12 Apr" },
      left: 0,
    });
    expect(host.textContent).not.toContain("12 of 12 seen");
  });
  it("earned here links to the achievements page", () => {
    mount({
      stamp: { text: "Every stop · 12 Apr" },
      left: 0,
      earned: "Earned here: Unfinished Business · Trailhead Silver",
    });
    const a = host.querySelector("a")!;
    expect(a.getAttribute("href")).toBe("/achievements");
    expect(a.textContent).toBe("Earned here: Unfinished Business · Trailhead Silver");
    // A 44 px target (8 + 20 + 16) from padding, taken back by margins so the line sits where
    // it did; padding, not a min height, so a wrapped line still grows its row.
    for (const c of ["pt-2", "pb-4", "-mt-2", "-mb-4"]) expect(a.classList).toContain(c);
    expect(a.classList).not.toContain("min-h-11");
  });
});
