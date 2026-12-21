// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vite-plus/test";
import { createRoot, createSignal, flush } from "solid-js";
import type { Trip } from "~/lib/api/trips";

const state = vi.hoisted(() => ({
  tracking: "old" as "new" | "old" | "unknown",
  kept: [] as unknown[],
  deleted: [] as unknown[],
  drafts: [] as unknown[],
  /** Filters whose query is still loading, on top of `pending` for all. */
  pendingFilters: [] as string[],
  /** Each filter's `enabled` accessor, as the hook passed it. */
  enabled: {} as Record<string, () => boolean>,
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
vi.mock("~/lib/api/entitlements", () => ({ useTripProgress: () => () => false }));
vi.mock("~/lib/api/trip-capability", () => ({
  useTripTracking: () => () => {
    flip.version?.();
    return state.tracking;
  },
}));
vi.mock("~/lib/api/trips", () => ({
  useTrips: (opts: { filter: "kept" | "drafts" | "deleted"; enabled: () => boolean }) => {
    state.enabled[opts.filter] = opts.enabled;
    const pending = () => state.pending || state.pendingFilters.includes(opts.filter);
    return {
      get isSuccess() {
        return !pending();
      },
      get isLoading() {
        return pending();
      },
      isError: false,
      get data() {
        return pending() ? undefined : state[opts.filter];
      },
    };
  },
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
  it("a trip moved to drafts takes its twin and device copy with it, and lists no row", async () => {
    Object.assign(state, {
      tracking: "new",
      kept: [],
      deleted: [],
      drafts: [trip({ savedAt: undefined, sourceSessionId: "sess-1" })],
      cloud: [bookmark, { id: "b2", title: "Lisbon weekend", session_id: "sess-1" }],
      offline: [
        {
          id: "sess-1",
          cityName: "Lisbon",
          title: "Lisbon weekend",
          payload: {},
          stopCount: 3,
          savedAt: "2026-11-01T10:00:00Z",
          sourceUrl: "/itinerary?sessionId=sess-1",
          tripId: "t1",
        },
      ],
    });
    const s = mount();
    await tick();
    expect(s.items().map((i) => i.key)).toEqual(["cloud:b1"]);
    state.drafts = [];
    s.dispose();
  });

  it("a sessionless bookmark sharing a draft's title stays in Older saves", async () => {
    Object.assign(state, {
      tracking: "new",
      kept: [],
      deleted: [],
      drafts: [trip({ savedAt: undefined, sourceSessionId: "sess-1" })],
      cloud: [{ id: "b2", title: "Lisbon weekend", created_at: "2026-10-01T00:00:00Z" }],
      offline: [],
    });
    const s = mount();
    await tick();
    expect(s.items().map((i) => i.key)).toEqual(["cloud:b2"]);
    expect(s.items()[0]).toMatchObject({ legacy: true });
    state.drafts = [];
    s.dispose();
  });

  it("a bookmark whose session is a draft's stays hidden", async () => {
    Object.assign(state, {
      tracking: "new",
      kept: [],
      deleted: [],
      drafts: [trip({ savedAt: undefined, sourceSessionId: "sess-1" })],
      cloud: [bookmark, { id: "b2", title: "Another name", session_id: "sess-1" }],
      offline: [],
    });
    const s = mount();
    await tick();
    expect(s.items().map((i) => i.key)).toEqual(["cloud:b1"]);
    state.drafts = [];
    s.dispose();
  });

  it("drafts are asked for only on a tracking server, and never hold the list back", async () => {
    Object.assign(state, {
      tracking: "new",
      kept: [trip()],
      deleted: [],
      drafts: [],
      cloud: [bookmark],
      offline: [],
      pendingFilters: ["drafts"],
    });
    const s = mount();
    await tick();
    expect(state.enabled.drafts?.()).toBe(true);
    expect(s.items().map((i) => i.key)).toEqual(["trip:t1", "cloud:b1"]);
    state.tracking = "old";
    expect(state.enabled.drafts?.()).toBe(false);
    state.pendingFilters = [];
    s.dispose();
  });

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
