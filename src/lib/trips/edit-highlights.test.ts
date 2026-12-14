import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import {
  HIGHLIGHT_TTL_MS,
  clearEditHighlights,
  editHighlights,
  highlightOf,
  setEditHighlights as set,
} from "./edit-highlights";

// Store writes land on the next flush; each call below is its own turn.
const setEditHighlights = (id: string, h: Parameters<typeof set>[1]) => {
  set(id, h);
  flush();
};
const advance = (ms: number) => {
  vi.advanceTimersByTime(ms);
  flush();
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  clearEditHighlights("t1");
  clearEditHighlights("t2");
  flush();
  vi.useRealTimers();
});

describe("edit highlights", () => {
  it("holds a trip's highlights until the ttl, then drops them", () => {
    setEditHighlights("t1", { added: ["s1"], changed: ["s2"], version: 4n });
    expect(editHighlights("t1")?.added.has("s1")).toBe(true);
    expect(editHighlights("t1")?.changed.has("s2")).toBe(true);
    expect(editHighlights("t1")?.version).toBe(4n);
    expect(editHighlights("t2")).toBeUndefined();
    advance(HIGHLIGHT_TTL_MS);
    expect(editHighlights("t1")).toBeUndefined();
  });

  it("setting again replaces the entry and restarts its timer", () => {
    setEditHighlights("t1", { added: ["s1"], changed: ["s2"], version: 4n });
    advance(HIGHLIGHT_TTL_MS - 1000);
    setEditHighlights("t1", { added: ["s3"], changed: [], version: 5n });
    advance(HIGHLIGHT_TTL_MS - 1000);
    expect(editHighlights("t1")?.added.has("s3")).toBe(true);
    expect(editHighlights("t1")?.added.has("s1")).toBe(false);
    expect(editHighlights("t1")?.changed.size).toBe(0);
    advance(1000);
    expect(editHighlights("t1")).toBeUndefined();
  });

  it("clear removes the entry and its timer", () => {
    setEditHighlights("t1", { added: ["s1"], changed: [], version: 4n });
    clearEditHighlights("t1");
    flush();
    expect(editHighlights("t1")).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("highlightOf names added and changed stops, and nothing after clear", () => {
    setEditHighlights("t1", { added: ["a", "both"], changed: ["c", "both"], version: 4n });
    expect(highlightOf("t1", "a")).toBe("added");
    expect(highlightOf("t1", "c")).toBe("changed");
    expect(highlightOf("t1", "both")).toBe("added");
    expect(highlightOf("t1", "x")).toBeUndefined();
    expect(highlightOf("t2", "a")).toBeUndefined();
    clearEditHighlights("t1");
    flush();
    expect(highlightOf("t1", "a")).toBeUndefined();
    expect(highlightOf("t1", "c")).toBeUndefined();
  });
});
