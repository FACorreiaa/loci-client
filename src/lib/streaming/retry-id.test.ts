import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createRetryIds, RETRY_ID_TTL_MS, retryKey } from "./retry-id";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createRetryIds", () => {
  it("reuses the id of a failed send for Try again, and only then", () => {
    const ids = createRetryIds(1000);
    const a = ids.idFor("add a cafe");
    expect(ids.idFor("add a cafe")).not.toBe(a); // never failed: a new message gets a new id
    const b = ids.idFor("add a cafe");
    ids.failed("add a cafe");
    expect(ids.idFor("add a cafe")).toBe(b); // Try again reuses it
    ids.settled("add a cafe");
    expect(ids.idFor("add a cafe")).not.toBe(b);
    const c = ids.idFor("x");
    ids.failed("x");
    vi.advanceTimersByTime(1001);
    expect(ids.idFor("x")).not.toBe(c);
    const d = ids.idFor(retryKey("add a cafe", "t1"));
    ids.failed(retryKey("add a cafe", "t1"));
    expect(ids.idFor(retryKey("add a cafe", "t2"))).not.toBe(d); // the same words about another trip
    expect(ids.idFor(retryKey(" add a cafe ", "t1"))).toBe(d);
  });

  it("keeps a failed id for five minutes by default", () => {
    expect(RETRY_ID_TTL_MS).toBe(300_000);
    const ids = createRetryIds();
    const a = ids.idFor("m");
    ids.failed("m");
    vi.advanceTimersByTime(RETRY_ID_TTL_MS - 1);
    expect(ids.idFor("m")).toBe(a);
  });

  it("does not share ids between surfaces", () => {
    const one = createRetryIds();
    const two = createRetryIds();
    const a = one.idFor("m");
    one.failed("m");
    expect(two.idFor("m")).not.toBe(a);
  });

  it("builds the key from the trip and the trimmed text", () => {
    expect(retryKey("  hi ", "t1")).toBe("t1\nhi");
    expect(retryKey("hi")).toBe("\nhi");
  });
});
