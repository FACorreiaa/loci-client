import { describe, expect, it, vi } from "vite-plus/test";

// recents.ts pulls in the router (via useAuthGate) and the live transport;
// neither is exercised by fetchRecentInteractions, and the router touches
// `window` at import time.
vi.mock("../auth/useAuthGate", () => ({ useAuthGate: () => () => true }));
vi.mock("../connect-transport", () => ({ transport: {} }));
vi.mock("../api", () => ({ getAuthToken: () => null, authAPI: {} }));

const { fetchRecentInteractions, fetchActivityHistory } = await import("./recents");

const signedIn = async () => "user-1";

describe("fetchRecentInteractions", () => {
  it("surfaces an RPC failure instead of reporting no cities", async () => {
    const client = { getRecentInteractions: vi.fn().mockRejectedValue(new Error("unavailable")) };
    await expect(fetchRecentInteractions(10, { client: client, userId: signedIn })).rejects.toThrow(
      "unavailable",
    );
  });

  it("is empty, without a call, when nobody is signed in", async () => {
    const client = { getRecentInteractions: vi.fn() };
    const res = await fetchRecentInteractions(10, {
      client: client,
      userId: async () => null,
    });
    expect(res.cities).toEqual([]);
    expect(client.getRecentInteractions).not.toHaveBeenCalled();
  });

  it("maps city summaries", async () => {
    const client = {
      getRecentInteractions: vi.fn().mockResolvedValue({
        citySummaries: [
          {
            cityName: "Lisbon",
            cityId: "c1",
            interactionCount: 2,
            latestInteraction: { seconds: 1_800_000_000n },
            recentInteractions: [{ id: "i1", userId: "user-1", description: "tram 28" }],
          },
        ],
        totalCount: 1,
      }),
    };
    const res = await fetchRecentInteractions(10, { client: client, userId: signedIn });
    expect(res.total).toBe(1);
    expect(res.cities[0].city_name).toBe("Lisbon");
    expect(res.cities[0].total_interactions).toBe(2);
    expect(res.cities[0].interactions[0].prompt).toBe("tram 28");
  });
});

const tripEdit = {
  id: "i1",
  entityId: "t1",
  entityType: "trip_edit",
  tripId: "t1",
  description: "Edited Lisbon · 3 days",
  cityName: "Lisbon",
  metadata: { kind: "trip_edit" },
};
const run = async (interaction: object) => {
  const client = {
    getInteractionHistory: vi
      .fn()
      .mockResolvedValue({ interactions: [interaction], totalCount: 1 }),
  };
  const page = await fetchActivityHistory(40, 0, { client, userId: signedIn });
  return { client, entries: page.entries };
};

describe("fetchActivityHistory trip edits", () => {
  it("asks for trip edits", async () => {
    const { client } = await run(tripEdit);
    expect(client.getInteractionHistory.mock.calls[0][0].includeTripEdits).toBe(true);
  });

  it("maps a trip edit row", async () => {
    const { entries } = await run(tripEdit);
    expect(entries[0]).toMatchObject({
      kind: "trip_edit",
      detail: "trip_edit",
      tripId: "t1",
      label: "Edited Lisbon · 3 days",
    });
  });

  it("falls back to metadata.trip_id, then entityId, for the trip id", async () => {
    const meta = await run({
      ...tripEdit,
      tripId: "",
      metadata: { kind: "trip_edit", trip_id: "t2" },
    });
    expect(meta.entries[0].tripId).toBe("t2");
    const entity = await run({ ...tripEdit, tripId: "" });
    expect(entity.entries[0].tripId).toBe("t1");
  });

  it("leaves tripId off an ordinary prompt", async () => {
    const { entries } = await run({
      id: "p1",
      entityId: "s1",
      entityType: "itinerary",
      description: "x",
      cityName: "Porto",
      metadata: {},
    });
    expect(entries[0].tripId).toBeUndefined();
  });
});
