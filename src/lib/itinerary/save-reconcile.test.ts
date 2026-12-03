// @vitest-environment happy-dom
// Save and the one-time reconcile, through the real device store: a copy
// written by a Save that kept the trip must not be reconciled again.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("~/lib/connect-transport", () => ({ transport: {} }));

import type { Trip } from "@/lib/api/trips";
import type { TripTracking } from "@/lib/api/trip-capability";
import {
  clearOfflineItineraries,
  getOfflineItinerary,
  listOfflineItineraries,
  markItineraryReconciled,
  saveItineraryOffline,
  type OfflineItinerary,
} from "@/lib/itinerary-offline-store";
import { reconcileDeviceCopies } from "@/lib/trips/reconcile-device-copies";
import { saveMultiCity, saveToAccount } from "./save";

const USER = "u1";

const keptTrip = {
  id: "t1",
  version: 2n,
  savedAt: "2026-12-02T09:00:00Z",
  startDate: "",
  days: [{ id: "d1", stops: [{ id: "s1", name: "Castelo" }] }],
} as unknown as Trip;
// What the server holds after the user moved the trip to drafts and cleared its note.
const draftTrip = { ...keptTrip, savedAt: undefined, version: 3n } as unknown as Trip;

const copy = (over: Partial<OfflineItinerary> = {}): OfflineItinerary => ({
  id: "sess-1",
  cityName: "Lisbon",
  title: "Lisbon",
  payload: {},
  stopCount: 1,
  savedAt: "2026-12-02T09:00:00Z",
  sourceUrl: "/itinerary?sessionId=sess-1",
  tripId: "t1",
  stopNotes: { Castelo: "go early" },
  tripStartDate: "2027-01-10",
  ...over,
});

/** The single-city Save as the itinerary page runs it. */
async function pageSave(tracking: TripTracking, entry = copy()) {
  const hadCopy = await getOfflineItinerary(entry.id)
    .then(Boolean)
    .catch(() => true);
  await saveItineraryOffline(entry);
  return saveToAccount({
    signedIn: true,
    tracking,
    trip: { ...keptTrip, savedAt: undefined },
    sessionId: entry.id,
    lookup: async () => null,
    keep: async () => keptTrip,
    bookmark: async () => undefined,
    onUnimplemented: () => {},
    copyIsNew: !hadCopy,
    markReconciled: () => markItineraryReconciled(entry.id, USER),
  });
}

/** The multi-city Save as the itinerary page runs it. */
const multiCitySave = (tracking: TripTracking) =>
  saveMultiCity({
    signedIn: true,
    tracking,
    tripId: "t1",
    loadTrip: async () => keptTrip,
    hasCopy: () => getOfflineItinerary("sess-1").then(Boolean),
    saveDevice: (tripId) => saveItineraryOffline(copy({ tripId })),
    setKept: async () => keptTrip,
    onUnimplemented: () => false,
    markReconciled: () => markItineraryReconciled("sess-1", USER),
  });

function reconcile() {
  const deps = {
    userId: USER,
    today: "2026-12-02",
    isCurrentUser: () => true,
    list: listOfflineItineraries,
    mark: markItineraryReconciled,
    fetchTrip: vi.fn(async () => draftTrip),
    setKept: vi.fn(async (): Promise<Trip> => ({ ...draftTrip, savedAt: "2026-12-02T10:00:00Z" })),
    setStopNote: vi.fn(async () => draftTrip),
    setDates: vi.fn(async () => draftTrip),
    onUnimplemented: vi.fn(),
  };
  return { deps, run: () => reconcileDeviceCopies(deps) };
}

beforeEach(async () => {
  await clearOfflineItineraries();
});

describe("Save, then the next reconcile", () => {
  it("a copy saved on a new server is skipped by the next reconcile", async () => {
    expect(await pageSave("new")).toEqual({ kept: true });
    expect((await getOfflineItinerary("sess-1"))?.reconciledBy?.[USER]).toBeDefined();

    const { deps, run } = reconcile();
    await run();
    expect(deps.fetchTrip).not.toHaveBeenCalled();
    expect(deps.setKept).not.toHaveBeenCalled();
    expect(deps.setStopNote).not.toHaveBeenCalled();
    expect(deps.setDates).not.toHaveBeenCalled();
  });

  it("a copy saved on an old server is still reconciled", async () => {
    expect(await pageSave("old")).toEqual({ kept: false });
    expect((await getOfflineItinerary("sess-1"))?.reconciledBy).toBeUndefined();

    const { deps, run } = reconcile();
    await run();
    expect(deps.setKept).toHaveBeenCalledWith("t1", true);
    expect(deps.setStopNote).toHaveBeenCalled();
  });

  it("a re-save of an older, unreconciled copy leaves it for the reconcile", async () => {
    // Written before the server tracked trips: its note was never pushed.
    await saveItineraryOffline(copy());
    expect(await pageSave("new")).toEqual({ kept: true });
    expect((await getOfflineItinerary("sess-1"))?.reconciledBy).toBeUndefined();

    const { deps, run } = reconcile();
    await run();
    expect(deps.setStopNote).toHaveBeenCalled();
  });

  it("a multi-city copy saved on a new server is skipped by the next reconcile", async () => {
    expect(await multiCitySave("new")).toBe("synced");
    const fresh = reconcile();
    await fresh.run();
    expect(fresh.deps.setKept).not.toHaveBeenCalled();

    await clearOfflineItineraries();
    expect(await multiCitySave("old")).toBe("device");
    const old = reconcile();
    await old.run();
    expect(old.deps.setKept).toHaveBeenCalledWith("t1", true);
  });
});
