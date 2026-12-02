import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vite-plus/test";
import type { Trip } from "@/lib/api/trips";
import {
  bookmarkRequest,
  endDateFor,
  isSavedState,
  savedLabel,
  planMultiCitySave,
  planSave,
  saveMultiCity,
  saveToAccount,
  serverStopNotes,
  stopForNote,
} from "./save";

const stop = (id: string, name: string, userNote?: string) => ({
  id,
  name,
  poiId: "",
  orderIndex: 0,
  notes: "",
  userNote,
});
const trip = (over: Partial<Trip> = {}, days = [[stop("s1", "Castelo")]]): Trip =>
  ({
    id: "t1",
    version: 4n,
    days: days.map((stops, i) => ({ id: `d${i}`, dayNumber: i + 1, stops })),
    ...over,
  }) as unknown as Trip;

const deps = () => ({
  lookup: vi.fn(async () => undefined as Trip | undefined),
  keep: vi.fn(async (): Promise<unknown> => ({ id: "t1" })),
  bookmark: vi.fn(async () => undefined),
  onUnimplemented: vi.fn(),
});

describe("planSave", () => {
  it("keeps then bookmarks on a new server with an owned trip", () => {
    expect(planSave({ signedIn: true, tracking: "new", trip: trip(), sessionId: "s" })).toEqual([
      "device",
      "keep",
      "bookmark",
    ]);
  });
  it("only bookmarks on an old or unknown server", () => {
    for (const tracking of ["old", "unknown"] as const) {
      expect(planSave({ signedIn: true, tracking, trip: trip(), sessionId: "s" })).toEqual([
        "device",
        "bookmark",
      ]);
    }
  });
  it("stops at the device when signed out, and never keeps a trip that is not the caller's", () => {
    expect(planSave({ signedIn: false, tracking: "new", trip: trip(), sessionId: "s" })).toEqual([
      "device",
    ]);
    const theirs = trip({ owner: { id: "u" } as Trip["owner"] });
    expect(planSave({ signedIn: true, tracking: "new", trip: theirs, sessionId: "s" })).toEqual([
      "device",
      "bookmark",
    ]);
  });
});

describe("saveToAccount", () => {
  it("new server keeps the trip and bookmarks with the session id", async () => {
    const d = deps();
    const out = await saveToAccount({
      signedIn: true,
      tracking: "new",
      trip: trip(),
      sessionId: "sess",
      ...d,
    });
    expect(out).toEqual({ kept: true });
    expect(d.keep).toHaveBeenCalledOnce();
    expect(d.bookmark).toHaveBeenCalledOnce();
    expect(d.lookup).not.toHaveBeenCalled();
  });

  it("old server bookmarks with the session id and does not keep", async () => {
    const d = deps();
    const out = await saveToAccount({
      signedIn: true,
      tracking: "old",
      trip: trip(),
      sessionId: "sess",
      ...d,
    });
    expect(out).toEqual({ kept: false });
    expect(d.keep).not.toHaveBeenCalled();
    expect(d.lookup).not.toHaveBeenCalled();
    expect(d.bookmark).toHaveBeenCalledOnce();
  });

  it("Unimplemented from keep falls back to the bookmark in the same click", async () => {
    const d = deps();
    const err = new ConnectError("nope", Code.Unimplemented);
    d.keep.mockRejectedValue(err);
    const out = await saveToAccount({
      signedIn: true,
      tracking: "new",
      trip: trip(),
      sessionId: "sess",
      ...d,
    });
    expect(out).toEqual({ kept: false });
    expect(d.onUnimplemented).toHaveBeenCalledWith(err);
    expect(d.bookmark).toHaveBeenCalledOnce();
  });

  it("looks the trip up once when a new server has none yet", async () => {
    const d = deps();
    d.lookup.mockResolvedValue(trip());
    await saveToAccount({ signedIn: true, tracking: "new", sessionId: "sess", ...d });
    expect(d.lookup).toHaveBeenCalledOnce();
    expect(d.keep).toHaveBeenCalledOnce();

    const none = deps();
    const out = await saveToAccount({ signedIn: true, tracking: "new", sessionId: "s", ...none });
    expect(out).toEqual({ kept: false });
    expect(none.keep).not.toHaveBeenCalled();
    expect(none.bookmark).toHaveBeenCalledOnce();
  });

  it("a keep that resolves null is not a keep, and a failing bookmark is reported", async () => {
    const d = deps();
    d.keep.mockResolvedValue(null);
    d.bookmark.mockRejectedValue(new ConnectError("down", Code.Unavailable));
    await expect(
      saveToAccount({ signedIn: true, tracking: "new", trip: trip(), sessionId: "s", ...d }),
    ).rejects.toThrow("down");
    d.bookmark.mockResolvedValue(undefined);
    const out = await saveToAccount({
      signedIn: true,
      tracking: "new",
      trip: trip(),
      sessionId: "s",
      ...d,
    });
    expect(out).toEqual({ kept: false });
  });

  it("new server bookmark is sent with the session id", async () => {
    const d = deps();
    await saveToAccount({ signedIn: true, tracking: "new", trip: trip(), sessionId: "s", ...d });
    expect(d.bookmark).toHaveBeenCalledWith(true);
  });

  it("a bookmark with a stale session id is retried without it", async () => {
    const d = deps();
    d.bookmark.mockRejectedValueOnce(new ConnectError("fk", Code.Internal));
    const out = await saveToAccount({
      signedIn: true,
      tracking: "old",
      trip: trip(),
      sessionId: "s",
      ...d,
    });
    expect(out).toEqual({ kept: false });
    expect(d.bookmark.mock.calls).toEqual([[true], [false]]);
  });

  it("a tracking server's bookmark is never retried without its session", async () => {
    // Sessionless, a tracking server keeps the newest same-city draft instead.
    const kept = deps();
    kept.bookmark.mockRejectedValue(new ConnectError("fk", Code.Internal));
    const out = await saveToAccount({
      signedIn: true,
      tracking: "new",
      trip: trip(),
      sessionId: "s",
      ...kept,
    });
    expect(out).toEqual({ kept: true });
    expect(kept.bookmark.mock.calls).toEqual([[true]]);

    // Nothing to keep (no trip found) on a tracking server: still no retry.
    const none = deps();
    none.bookmark.mockRejectedValue(new ConnectError("fk", Code.Internal));
    await expect(
      saveToAccount({ signedIn: true, tracking: "new", sessionId: "s", ...none }),
    ).rejects.toThrow("fk");
    expect(none.bookmark.mock.calls).toEqual([[true]]);
  });

  it("the sessionless retry still runs on an unknown server, and once keep proves it old", async () => {
    const unknown = deps();
    unknown.bookmark.mockRejectedValueOnce(new ConnectError("fk", Code.Internal));
    await saveToAccount({
      signedIn: true,
      tracking: "unknown",
      trip: trip(),
      sessionId: "s",
      ...unknown,
    });
    expect(unknown.bookmark.mock.calls).toEqual([[true], [false]]);

    const rolledBack = deps();
    rolledBack.keep.mockRejectedValue(new ConnectError("nope", Code.Unimplemented));
    rolledBack.bookmark.mockRejectedValueOnce(new ConnectError("fk", Code.Internal));
    const out = await saveToAccount({
      signedIn: true,
      tracking: "new",
      trip: trip(),
      sessionId: "s",
      ...rolledBack,
    });
    expect(out).toEqual({ kept: false });
    expect(rolledBack.bookmark.mock.calls).toEqual([[true], [false]]);
  });

  it("marks only a new device copy reconciled, and only once the trip is kept", async () => {
    const run = async (over: Partial<Parameters<typeof saveToAccount>[0]>) => {
      const markReconciled = vi.fn(async () => undefined);
      await saveToAccount({
        signedIn: true,
        tracking: "new",
        trip: trip(),
        sessionId: "s",
        ...deps(),
        copyIsNew: true,
        markReconciled,
        ...over,
      });
      return markReconciled;
    };
    expect(await run({})).toHaveBeenCalledOnce();
    expect(await run({ copyIsNew: false })).not.toHaveBeenCalled();
    expect(await run({ tracking: "old" })).not.toHaveBeenCalled();
    expect(await run({ keep: vi.fn(async () => null) })).not.toHaveBeenCalled();
    expect(
      await run({ trip: trip({ owner: { id: "u" } as Trip["owner"] }) }),
    ).not.toHaveBeenCalled();
    // A failing mark never fails the save.
    const failing = vi.fn(async () => {
      throw new Error("idb");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(run({ markReconciled: failing })).resolves.toBeDefined();
  });

  it("an Unimplemented bookmark is not retried", async () => {
    const d = deps();
    d.bookmark.mockRejectedValue(new ConnectError("x", Code.Unimplemented));
    await expect(
      saveToAccount({ signedIn: true, tracking: "old", trip: trip(), sessionId: "s", ...d }),
    ).rejects.toThrow("x");
    expect(d.bookmark).toHaveBeenCalledOnce();
  });

  it("any other keep failure is reported", async () => {
    const d = deps();
    d.keep.mockRejectedValue(new ConnectError("down", Code.Unavailable));
    await expect(
      saveToAccount({ signedIn: true, tracking: "new", trip: trip(), sessionId: "s", ...d }),
    ).rejects.toThrow("down");
  });
});

describe("notes", () => {
  it("a note commit finds the single stop with that name", () => {
    expect(stopForNote(trip(), "castelo")?.id).toBe("s1");
  });
  it("an ambiguous stop name stays on the device", () => {
    const twice = trip({}, [[stop("a", "Café")], [stop("b", "Cafe")]]);
    expect(stopForNote(twice, "Café")).toBeUndefined();
    expect(stopForNote(twice, "Nowhere")).toBeUndefined();
  });
  it("the server's notes win, minus ambiguous names", () => {
    const t = trip({}, [
      [stop("a", "Café", "x"), stop("c", "Castelo", "keep")],
      [stop("b", "Cafe")],
    ]);
    expect(serverStopNotes(t)).toEqual({ Castelo: "keep" });
  });
});

describe("dates", () => {
  it("ends start + days - 1, across a month", () => {
    expect(endDateFor("2026-11-29", 4)).toBe("2026-12-02");
    expect(endDateFor("2026-11-29", 1)).toBe("2026-11-29");
  });
});

describe("multi-city", () => {
  it("records and keeps route.tripId", () => {
    expect(
      planMultiCitySave({ signedIn: true, tracking: "new", tripId: "t9", owned: true }),
    ).toEqual({
      recordTripId: "t9",
      keep: true,
    });
    expect(
      planMultiCitySave({ signedIn: true, tracking: "old", tripId: "t9", owned: true }),
    ).toEqual({
      recordTripId: "t9",
      keep: false,
    });
    expect(planMultiCitySave({ signedIn: true, tracking: "new" }).keep).toBe(false);
    // A co-planner's trip is recorded but not kept.
    expect(
      planMultiCitySave({ signedIn: true, tracking: "new", tripId: "t9", owned: false }),
    ).toEqual({ recordTripId: "t9", keep: false });
  });
});

describe("isSavedState", () => {
  it("is true for a kept trip with no device copy", () => {
    expect(isSavedState({ savedOffline: false, trip: trip({ savedAt: "2026-12-01" }) })).toBe(true);
    expect(isSavedState({ savedOffline: false, trip: trip() })).toBe(false);
    expect(isSavedState({ savedOffline: true })).toBe(true);
  });
});

describe("savedLabel", () => {
  it("says on this device only when there is a device copy", () => {
    expect(savedLabel({ savedOffline: true })).toBe("Saved on this device");
    expect(savedLabel({ savedOffline: false })).toBe("Saved to your trips");
  });
});

describe("bookmarkRequest", () => {
  it("carries session_id, and drops it on the retry", () => {
    expect(bookmarkRequest({ title: "t" }, "sess", true)).toEqual({
      title: "t",
      session_id: "sess",
    });
    expect(bookmarkRequest({ title: "t" }, "sess", false).session_id).toBeUndefined();
  });
});

const multi = (over: Partial<Parameters<typeof saveMultiCity>[0]> = {}) => {
  const mocks = {
    loadTrip: vi.fn(async () => trip()),
    saveDevice: vi.fn(async () => undefined),
    setKept: vi.fn(async () => undefined),
    onUnimplemented: vi.fn(() => false),
  };
  return {
    mocks,
    input: { signedIn: true, tracking: "new" as const, tripId: "t9", ...mocks, ...over },
  };
};

describe("saveMultiCity", () => {
  it("records route.tripId on the device copy and keeps it", async () => {
    const { mocks, input } = multi();
    expect(await saveMultiCity(input)).toBe("synced");
    expect(mocks.saveDevice).toHaveBeenCalledWith("t9");
    expect(mocks.setKept).toHaveBeenCalledWith("t9");
  });

  it("records but does not keep on an old server or a trip that is not the caller's", async () => {
    const old = multi({ tracking: "old" });
    expect(await saveMultiCity(old.input)).toBe("device");
    expect(old.mocks.saveDevice).toHaveBeenCalledWith("t9");
    expect(old.mocks.setKept).not.toHaveBeenCalled();

    const theirs = multi();
    theirs.mocks.loadTrip.mockResolvedValue(trip({ owner: { id: "u" } as Trip["owner"] }));
    expect(await saveMultiCity(theirs.input)).toBe("device");
    expect(theirs.mocks.setKept).not.toHaveBeenCalled();
  });

  it("falls back on Unimplemented and reports other failures", async () => {
    const a = multi();
    a.mocks.setKept.mockRejectedValue(new ConnectError("no", Code.Unimplemented));
    a.mocks.onUnimplemented.mockReturnValue(true);
    expect(await saveMultiCity(a.input)).toBe("device");
    const b = multi();
    b.mocks.setKept.mockRejectedValue(new ConnectError("down", Code.Unavailable));
    expect(await saveMultiCity(b.input)).toBe("failed");
  });
});
