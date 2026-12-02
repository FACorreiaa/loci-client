// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vite-plus/test";
import { createRoot, createSignal, flush } from "solid-js";
import type { Trip } from "~/lib/api/trips";

const state = vi.hoisted(() => ({
  tracking: "old" as "new" | "old" | "unknown",
  kept: [] as unknown[],
  deleted: [] as unknown[],
  cloud: [] as unknown[],
  offline: [] as unknown[],
  pending: false,
}));
const flip = vi.hoisted(() => ({ version: null as null | (() => number) }));

vi.mock("~/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: () => true }) }));
vi.mock("~/lib/api/favorites", () => ({
  useFavoritesList: () => ({
    isSuccess: true,
    isLoading: false,
    isError: false,
    data: { favorites: [] },
  }),
}));
vi.mock("~/lib/api/itineraries", () => ({
  useAllUserItineraries: () => ({
    isSuccess: true,
    isLoading: false,
    isError: false,
    data: { itineraries: state.cloud },
  }),
}));
vi.mock("~/lib/api/trip-capability", () => ({
  useTripTracking: () => () => {
    flip.version?.();
    return state.tracking;
  },
}));
vi.mock("~/lib/api/trips", () => ({
  useTrips: (opts: { filter: string }) => ({
    isSuccess: !state.pending,
    isLoading: state.pending,
    isError: false,
    get data() {
      return opts.filter === "kept" ? state.kept : state.deleted;
    },
  }),
}));
vi.mock("~/lib/itinerary-offline-store", () => ({
  listOfflineItineraries: async () => state.offline,
}));

import { useSavedItems } from "./use-saved-items";

const trip = (over: Partial<Trip> = {}): Trip =>
  ({
    id: "t1",
    userId: "u1",
    cityName: "Lisbon",
    title: "Lisbon weekend",
    days: [],
    savedAt: "2026-11-01T10:00:00Z",
    ...over,
  }) as unknown as Trip;

const bookmark = { id: "b1", title: "Porto", created_at: "2026-10-01T00:00:00Z" };
const tick = () => new Promise((r) => setTimeout(r, 10));

const mount = () => createRoot((dispose) => ({ ...useSavedItems(), dispose }));

describe("useSavedItems", () => {
  it("old server returns today's rows unchanged", async () => {
    Object.assign(state, {
      tracking: "old",
      kept: [trip()],
      deleted: [],
      cloud: [bookmark, { id: "t1", title: "twin" }],
      offline: [],
    });
    const s = mount();
    await tick();
    expect(s.items().map((i) => i.key)).toEqual(["cloud:b1", "cloud:t1"]);
    expect(s.items().every((i) => i.kind === "itinerary" && !i.legacy && !i.tripId)).toBe(true);
    s.dispose();
  });

  it("new server lists kept trips first, then older saves without twins", async () => {
    Object.assign(state, {
      tracking: "new",
      kept: [trip()],
      deleted: [],
      cloud: [bookmark, { id: "t1", title: "twin" }],
      offline: [],
    });
    const s = mount();
    await tick();
    const rows = s.items();
    expect(rows.map((i) => i.key)).toEqual(["trip:t1", "cloud:b1"]);
    expect(rows[1]).toMatchObject({ legacy: true });
    s.dispose();
  });

  it("kept query pending, bookmarks still listed", async () => {
    Object.assign(state, {
      tracking: "new",
      kept: [],
      deleted: [],
      cloud: [bookmark],
      offline: [],
      pending: true,
    });
    const s = mount();
    await tick();
    expect(s.status()).toBe("ready");
    expect(s.items().map((i) => i.key)).toEqual(["cloud:b1"]);
    state.pending = false;
    s.dispose();
  });

  it("capability flipping to old mid-session shows bookmarks, never an empty list", async () => {
    Object.assign(state, {
      tracking: "new",
      kept: [trip()],
      deleted: [],
      cloud: [bookmark],
      offline: [],
    });
    const [v, setV] = createSignal(0);
    flip.version = v;
    const s = mount();
    await tick();
    expect(s.items().map((i) => i.key)).toContain("trip:t1");
    state.tracking = "old";
    state.kept = [];
    setV(1);
    flush();
    expect(s.items().map((i) => i.key)).toEqual(["cloud:b1"]);
    expect(s.status()).toBe("ready");
    flip.version = null;
    s.dispose();
  });
});
