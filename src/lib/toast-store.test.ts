import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { dismissToast, showToast as show, toasts, type Toast } from "./toast-store";

// Store writes land on the next flush; each call below is its own turn.
const showToast = (t: Toast) => {
  show(t);
  flush();
};
const advance = (ms: number) => {
  vi.advanceTimersByTime(ms);
  flush();
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const id of toasts.map((t) => t.id)) dismissToast(id);
  flush();
  vi.useRealTimers();
});

describe("toast ttlMs", () => {
  it("a toast with ttlMs dismisses itself", () => {
    showToast({ id: "a", title: "Trip deleted", ttlMs: 8000 });
    advance(7999);
    expect(toasts.map((t) => t.id)).toEqual(["a"]);
    advance(1);
    expect(toasts).toHaveLength(0);
  });

  it("a toast without ttlMs stays until dismissed", () => {
    showToast({ id: "b", title: "Search finished" });
    advance(10 * 60 * 1000);
    expect(toasts.map((t) => t.id)).toEqual(["b"]);
  });

  it("showing the same id again restarts the clock", () => {
    showToast({ id: "c", title: "one", ttlMs: 1000 });
    advance(900);
    showToast({ id: "c", title: "two", ttlMs: 1000 });
    advance(900);
    expect(toasts.map((t) => t.title)).toEqual(["two"]);
    advance(100);
    expect(toasts).toHaveLength(0);
  });

  it("a replacement without ttlMs is not removed by the old timer", () => {
    showToast({ id: "d", title: "timed", ttlMs: 1000 });
    showToast({ id: "d", title: "sticky" });
    advance(5000);
    expect(toasts.map((t) => t.title)).toEqual(["sticky"]);
  });
});
