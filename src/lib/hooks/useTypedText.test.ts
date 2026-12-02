// @vitest-environment happy-dom

import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { useTypedText } from "./useTypedText";

// The hook is set up inside createRoot and driven from outside it: a write
// in the root's own body is a write in an owned scope. Writes are staged, so
// each one is flushed before the text is read back.
const mount = (live: boolean, opts?: { charsPerTick?: number; tickMs?: number }) =>
  createRoot((dispose) => {
    const [src, setSrc] = createSignal<string | undefined>(undefined);
    const typed = useTypedText(src, () => live, opts);
    const set = (value: string) => {
      setSrc(value);
      flush();
    };
    return { typed, setSrc: set, advance, dispose };
  });

const advance = (ms: number) => {
  vi.advanceTimersByTime(ms);
  flush();
};

describe("useTypedText", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the text whole when the session is not live", () => {
    const h = mount(false);
    h.setSrc("Funchal sits on the south coast.");
    expect(h.typed()).toBe("Funchal sits on the south coast.");
    h.dispose();
  });

  it("types the text out in chunks when live", () => {
    const h = mount(true, { charsPerTick: 4, tickMs: 10 });
    h.setSrc("abcdefghij");
    expect(h.typed()).toBe("");
    h.advance(10);
    expect(h.typed()).toBe("abcd");
    h.advance(10);
    expect(h.typed()).toBe("abcdefgh");
    h.advance(10);
    expect(h.typed()).toBe("abcdefghij");
    h.advance(50);
    expect(h.typed()).toBe("abcdefghij");
    h.dispose();
  });

  it("continues from the shared prefix when the same text is re-sent", () => {
    const h = mount(true, { charsPerTick: 2, tickMs: 10 });
    h.setSrc("hello world");
    h.advance(30);
    expect(h.typed()).toBe("hello ");
    // Same value: an equal write does not re-run the effect, so nothing restarts.
    h.setSrc("hello world");
    expect(h.typed()).toBe("hello ");
    h.advance(30);
    expect(h.typed()).toBe("hello world");
    h.dispose();
  });

  it("respects prefers-reduced-motion", () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("reduce") })) as any;
    const h = mount(true);
    h.setSrc("instant");
    expect(h.typed()).toBe("instant");
    h.dispose();
    window.matchMedia = original;
  });
});
