// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createComponent } from "solid-js";
import { render } from "@solidjs/web";
import TripNotice, { type TripNoticeProps } from "./TripNotice";

let host: HTMLElement | undefined;
let dispose: (() => void) | undefined;
const mount = (props: TripNoticeProps) => {
  dispose?.();
  host?.remove();
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(() => createComponent(TripNotice, props), host);
};
const text = () => host!.textContent ?? "";
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);

const onSearchInstead = vi.fn();
const onRetry = vi.fn();

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host?.remove();
  host = undefined;
  vi.clearAllMocks();
});

describe("TripNotice", () => {
  it("the edit limit always offers Pro plans", () => {
    mount({ notice: { kind: "edit_limit", message: "" }, onSearchInstead });
    expect(q("trip-notice")).not.toBeNull();
    expect(text()).toContain(
      "You've used today's AI edits. You can still edit the trip by hand, or try again tomorrow.",
    );
    expect(q("trip-notice-plans")!.getAttribute("href")).toBe("/pricing");
    expect(q("trip-notice-search")).not.toBeNull();
    expect(q("trip-notice-retry")).toBeNull();
    q("trip-notice-search")!.click();
    expect(onSearchInstead).toHaveBeenCalledTimes(1);
  });

  it("the edit limit reads the server's message when there is one", () => {
    const message = "You've used today's 5 AI edits. Edit the trip by hand, or try again tomorrow.";
    mount({ notice: { kind: "edit_limit", message } });
    expect(text()).toContain(message);
    expect(q("trip-notice-plans")).not.toBeNull();
    expect(q("trip-notice-search")).toBeNull();
  });

  it("the edit limit marks a search already sent", () => {
    mount({ notice: { kind: "edit_limit", message: "" }, searchedInstead: true, onSearchInstead });
    expect(q("trip-notice-search")).toBeNull();
    expect(text()).toContain("Searched instead");
  });

  it("in flight and dropped offer Try again", () => {
    mount({ notice: { kind: "dropped", message: "" }, onRetry });
    expect(text()).toContain("The connection dropped before Lugarly answered. Try again.");
    q("trip-notice-retry")!.click();
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(q("trip-notice-plans")).toBeNull();

    mount({ notice: { kind: "in_flight", message: "" }, onRetry });
    expect(text()).toContain("Still working on your last message. Try again in a moment.");
    expect(q("trip-notice-retry")).not.toBeNull();
    expect(q("trip-notice-search")).toBeNull();
  });
});
