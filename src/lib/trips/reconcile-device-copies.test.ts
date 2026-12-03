// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("~/lib/connect-transport", () => ({ transport: {} }));

import { Code, ConnectError } from "@connectrpc/connect";
import type { Trip } from "~/lib/api/trips";
import {
  clearOfflineItineraries,
  listOfflineItineraries,
  markItineraryReconciled,
  saveItineraryOffline,
  type OfflineItinerary,
} from "~/lib/itinerary-offline-store";
import {
  reconcileDeviceCopies,
  reconcileWhenTracking,
  type ReconcileDeps,
} from "./reconcile-device-copies";

const stop = (id: string, name: string, userNote?: string) => ({ id, name, userNote });

const mkTrip = (over: Record<string, unknown> = {}) =>
  ({
    id: "t1",
    version: 1n,
    savedAt: "2026-12-01T00:00:00Z",
    startDate: "",
    days: [
      { id: "d1", stops: [stop("s1", "Louvre"), stop("s2", "Cafe")] },
      { id: "d2", stops: [stop("s3", "Eiffel Tower")] },
    ],
    ...over,
  }) as unknown as Trip;

const rec = (over: Partial<OfflineItinerary> = {}): OfflineItinerary => ({
  id: "r1",
  cityName: "Paris",
  title: "Paris",
  payload: {},
  stopCount: 3,
  savedAt: "2026-11-01T00:00:00Z",
  sourceUrl: "/x",
  tripId: "t1",
  ...over,
});

function setup(records: OfflineItinerary[], trip: Trip | (() => Trip) = mkTrip()) {
  const marks: Array<[string, string]> = [];
  const current = typeof trip === "function" ? trip : () => trip;
  let version = 1n;
  const deps = {
    userId: "u1",
    today: "2026-12-02",
    isCurrentUser: vi.fn(() => true),
    list: vi.fn(async () => records),
    mark: vi.fn(async (id: string, u: string) => {
      marks.push([id, u]);
    }),
    fetchTrip: vi.fn(async () => current()),
    setKept: vi.fn(async () => ({
      ...current(),
      savedAt: "2026-12-02T00:00:00Z",
      version: ++version,
    })),
    setStopNote: vi.fn(async () => ({ ...current(), version: ++version })),
    setDates: vi.fn(async () => ({ ...current(), version: ++version })),
    onUnimplemented: vi.fn(),
  } satisfies ReconcileDeps;
  return { deps, marks };
}

describe("reconcileDeviceCopies", () => {
  it("fills an empty note and leaves a server note alone", async () => {
    const trip = mkTrip({
      days: [{ id: "d1", stops: [stop("s1", "Louvre", "server"), stop("s2", "Cafe")] }],
    });
    const { deps, marks } = setup(
      [rec({ stopNotes: { Louvre: "device", Cafe: "bring cash", Missing: "  " } })],
      trip,
    );
    const res = await reconcileDeviceCopies(deps);
    expect(deps.setStopNote).toHaveBeenCalledTimes(1);
    expect(deps.setStopNote).toHaveBeenCalledWith({
      tripId: "t1",
      stopId: "s2",
      note: "bring cash",
      baseVersion: 1n,
    });
    expect(marks).toEqual([["r1", "u1"]]);
    expect(res).toMatchObject({ pushed: 1, aborted: false });
  });

  it("cuts a long note to 2000 characters", async () => {
    const { deps } = setup([rec({ stopNotes: { Cafe: "x".repeat(2500) } })]);
    await reconcileDeviceCopies(deps);
    const call = deps.setStopNote.mock.calls[0] as unknown as [{ note: string }];
    expect(call[0].note).toHaveLength(2000);
  });

  it("skips an ambiguous stop name", async () => {
    const trip = mkTrip({
      days: [
        { id: "d1", stops: [stop("s1", "Louvre")] },
        { id: "d2", stops: [stop("s2", "louvre")] },
      ],
    });
    const { deps, marks } = setup([rec({ stopNotes: { Louvre: "twice" } })], trip);
    await reconcileDeviceCopies(deps);
    expect(deps.setStopNote).not.toHaveBeenCalled();
    expect(marks).toHaveLength(1);
  });

  it("chains versions across notes", async () => {
    const { deps } = setup([rec({ stopNotes: { Louvre: "a", Cafe: "b" } })]);
    await reconcileDeviceCopies(deps);
    const bases = deps.setStopNote.mock.calls.map(
      (c) => (c as unknown as [{ baseVersion: bigint }])[0].baseVersion,
    );
    expect(bases).toEqual([1n, 2n]);
  });

  it("retries once on a stale version", async () => {
    const { deps, marks } = setup([rec({ stopNotes: { Louvre: "a" } })]);
    deps.setStopNote.mockRejectedValueOnce(new ConnectError("stale", Code.FailedPrecondition));
    await reconcileDeviceCopies(deps);
    expect(deps.fetchTrip).toHaveBeenCalledTimes(2);
    expect(deps.setStopNote).toHaveBeenCalledTimes(2);
    expect(marks).toHaveLength(1);
  });

  it("leaves the record unmarked when the retry is stale too", async () => {
    const { deps, marks } = setup([rec({ stopNotes: { Louvre: "a" } })]);
    deps.setStopNote.mockRejectedValue(new ConnectError("stale", Code.FailedPrecondition));
    const res = await reconcileDeviceCopies(deps);
    expect(deps.setStopNote).toHaveBeenCalledTimes(2);
    expect(marks).toHaveLength(0);
    expect(res.aborted).toBe(false);
  });

  it("keeps a draft trip", async () => {
    const { deps } = setup([rec()], mkTrip({ savedAt: undefined }));
    await reconcileDeviceCopies(deps);
    expect(deps.setKept).toHaveBeenCalledWith("t1", true);
  });

  it("does not touch a trip that is already kept", async () => {
    const { deps } = setup([rec()]);
    await reconcileDeviceCopies(deps);
    expect(deps.setKept).not.toHaveBeenCalled();
  });

  it("NotFound marks only this user", async () => {
    await clearOfflineItineraries();
    await saveItineraryOffline(rec());
    const calls: Array<[string, string]> = [];
    const res = await reconcileDeviceCopies({
      ...setup([]).deps,
      list: listOfflineItineraries,
      mark: async (id, u) => {
        calls.push([id, u]);
        await markItineraryReconciled(id, u);
      },
      fetchTrip: async () => {
        throw new ConnectError("gone", Code.NotFound);
      },
    });
    expect(res.skipped).toBe(1);
    const [stored] = await listOfflineItineraries();
    expect(Object.keys(stored.reconciledBy ?? {})).toEqual(["u1"]);
    expect(stored.tripId).toBe("t1");
  });

  it("skips and marks a trip that belongs to someone else", async () => {
    const { deps, marks } = setup(
      [rec({ stopNotes: { Louvre: "a" } })],
      mkTrip({ owner: { id: "o" } }),
    );
    await reconcileDeviceCopies(deps);
    expect(deps.setStopNote).not.toHaveBeenCalled();
    expect(marks).toHaveLength(1);
  });

  it("a second user still reconciles a record the first user marked", async () => {
    await clearOfflineItineraries();
    await saveItineraryOffline(rec({ stopNotes: { Louvre: "a" } }));
    await markItineraryReconciled("r1", "u1");
    const base = setup([]).deps;
    const run = (userId: string) =>
      reconcileDeviceCopies({
        ...base,
        userId,
        list: listOfflineItineraries,
        mark: markItineraryReconciled,
      });
    expect((await run("u1")).pushed).toBe(0);
    expect(base.fetchTrip).not.toHaveBeenCalled();
    expect((await run("u2")).pushed).toBe(1);
    const [stored] = await listOfflineItineraries();
    expect(Object.keys(stored.reconciledBy ?? {}).sort()).toEqual(["u1", "u2"]);
  });

  it("Unimplemented aborts and marks nothing", async () => {
    const { deps, marks } = setup([rec({ id: "a" }), rec({ id: "b" })]);
    deps.fetchTrip.mockRejectedValue(new ConnectError("no", Code.Unimplemented));
    const res = await reconcileDeviceCopies(deps);
    expect(deps.onUnimplemented).toHaveBeenCalledTimes(1);
    expect(res.aborted).toBe(true);
    expect(marks).toHaveLength(0);
    expect(deps.fetchTrip).toHaveBeenCalledTimes(1);
  });

  it("a network error aborts and marks nothing", async () => {
    const { deps, marks } = setup([rec({ id: "a" }), rec({ id: "b" })]);
    deps.fetchTrip.mockRejectedValue(new ConnectError("down", Code.Unavailable));
    const res = await reconcileDeviceCopies(deps);
    expect(res.aborted).toBe(true);
    expect(marks).toHaveLength(0);
    expect(deps.onUnimplemented).not.toHaveBeenCalled();
  });

  it("a past start date is not pushed", async () => {
    const { deps } = setup([rec({ tripStartDate: "2026-12-01" })]);
    await reconcileDeviceCopies(deps);
    expect(deps.setDates).not.toHaveBeenCalled();
  });

  it("pushes today's date with an end of start plus days minus one", async () => {
    const { deps } = setup([rec({ tripStartDate: "2026-12-02" })]);
    await reconcileDeviceCopies(deps);
    expect(deps.setDates).toHaveBeenCalledWith({
      tripId: "t1",
      start: "2026-12-02",
      end: "2026-12-03",
      baseVersion: 1n,
    });
  });

  it("leaves a server start date alone, and ignores records without a trip", async () => {
    const { deps, marks } = setup(
      [rec({ tripStartDate: "2027-01-01" }), rec({ id: "no-trip", tripId: undefined })],
      mkTrip({ startDate: "2027-02-01" }),
    );
    await reconcileDeviceCopies(deps);
    expect(deps.setDates).not.toHaveBeenCalled();
    expect(marks).toEqual([["r1", "u1"]]);
  });
});

describe("reconcileDeviceCopies, failures and users", () => {
  it("an InvalidArgument on one record does not block the next", async () => {
    const { deps, marks } = setup([
      rec({ id: "bad", tripId: "tb", stopNotes: { Louvre: "a" } }),
      rec({ id: "good", tripId: "tg", stopNotes: { Cafe: "b" } }),
    ]);
    deps.setStopNote.mockRejectedValueOnce(new ConnectError("bad", Code.InvalidArgument));
    const res = await reconcileDeviceCopies(deps);
    expect(res.aborted).toBe(false);
    expect(res.skipped).toBe(1);
    expect(marks).toEqual([["good", "u1"]]);
  });

  it("stops before the next record when the user changes mid-run", async () => {
    const { deps, marks } = setup([rec({ id: "a" }), rec({ id: "b" })]);
    deps.isCurrentUser.mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValue(false);
    const res = await reconcileDeviceCopies(deps);
    expect(res.aborted).toBe(true);
    expect(marks).toEqual([["a", "u1"]]);
  });

  it("does nothing when the user already changed", async () => {
    const { deps } = setup([rec()]);
    deps.isCurrentUser.mockReturnValue(false);
    expect((await reconcileDeviceCopies(deps)).aborted).toBe(true);
    expect(deps.fetchTrip).not.toHaveBeenCalled();
  });

  it("a re-save keeps the reconciled marker", async () => {
    await clearOfflineItineraries();
    await saveItineraryOffline(rec());
    await markItineraryReconciled("r1", "u1");
    await saveItineraryOffline(rec({ title: "Renamed" }));
    const [stored] = await listOfflineItineraries();
    expect(stored.title).toBe("Renamed");
    expect(Object.keys(stored.reconciledBy ?? {})).toEqual(["u1"]);
  });
});

describe("reconcileWhenTracking", () => {
  beforeEach(() => vi.clearAllMocks());

  it("never runs when the capability is old", async () => {
    const { deps } = setup([rec()]);
    for (const tracking of ["old", "unknown"] as const) {
      expect(await reconcileWhenTracking(tracking, deps)).toBeNull();
    }
    expect(deps.list).not.toHaveBeenCalled();
    expect(await reconcileWhenTracking("new", deps)).toMatchObject({ aborted: false });
    expect(deps.list).toHaveBeenCalledTimes(1);
  });
});
