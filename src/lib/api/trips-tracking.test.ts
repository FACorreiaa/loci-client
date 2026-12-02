// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createComponent } from "solid-js";
import { render } from "@solidjs/web";
import {
  TripDraftSchema,
  TripListFilter,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";

const wire = vi.hoisted(() => ({
  calls: [] as { name: string; message: Record<string, unknown> }[],
  respond: undefined as undefined | ((name: string) => unknown),
  fail: undefined as undefined | ConnectError,
}));

// A transport that records each request and answers with an empty message
// (or whatever `respond` builds), so the request builders run for real.
vi.mock("../connect-transport", () => ({
  transport: {
    unary: async (
      method: { name: string; output: never },
      _s: unknown,
      _t: unknown,
      _h: unknown,
      message: Record<string, unknown>,
    ) => {
      wire.calls.push({ name: method.name, message });
      if (wire.fail) throw wire.fail;
      return {
        stream: false,
        method,
        header: new Headers(),
        trailer: new Headers(),
        message: wire.respond ? wire.respond(method.name) : create(method.output),
      };
    },
  },
}));
vi.mock("~/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: () => true }) }));

import {
  evictTrip,
  listTripsRequest,
  tripKeys,
  tripTracking,
  useDeleteTrip,
  useReorderStops,
  type Trip,
} from "./trips";
import { tripCapabilityKey } from "./trip-capability";
import { cacheTripOffline, getCachedTrip } from "../trip-offline-cache";
import { clearAuthToken, setAuthToken } from "../auth/tokens";
import {
  getOfflineItinerary,
  saveItineraryOffline,
  type OfflineItinerary,
} from "../itinerary-offline-store";

const USER = "user-1";
const trip = (id: string, savedAt?: string) =>
  ({
    id,
    title: id,
    cityName: "Lisbon",
    days: [],
    updatedAt: "2026-09-24T10:00:00Z",
    version: 3n,
    savedAt,
  }) as unknown as Trip;

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

beforeEach(() => {
  wire.calls = [];
  wire.respond = undefined;
  wire.fail = undefined;
  localStorage.clear();
});

describe("tripKeys", () => {
  it("listFiltered keys differ per filter and all sit under list()", () => {
    const keys = [
      tripKeys.listFiltered("kept", false),
      tripKeys.listFiltered("drafts", false),
      tripKeys.listFiltered("deleted", false),
      tripKeys.listFiltered("kept", true),
    ];
    expect(new Set(keys.map((k) => JSON.stringify(k))).size).toBe(4);
    expect(tripKeys.listFiltered("kept", true)).toEqual([
      "trips",
      "list",
      "filter",
      "kept",
      "with-member",
    ]);
    expect(tripKeys.listFiltered("drafts", false)[4]).toBe("own");
    for (const k of keys) expect(k.slice(0, 2)).toEqual([...tripKeys.list()]);
    expect(tripKeys.versions("t1")).toEqual(["trips", "versions", "t1"]);
  });
});

describe("listTripsRequest", () => {
  it("sends the filter enum and own-only when asked", () => {
    const r = listTripsRequest({ filter: "drafts" });
    expect(r.filter).toBe(TripListFilter.DRAFTS);
    expect(r.includeMember).toBe(false);
    expect(listTripsRequest({ filter: "kept" }).filter).toBe(TripListFilter.KEPT);
    expect(listTripsRequest({ filter: "deleted" }).filter).toBe(TripListFilter.DELETED);
  });
  it("sends UNSPECIFIED with no filter", () => {
    expect(listTripsRequest({ includeMember: true })).toMatchObject({
      filter: TripListFilter.UNSPECIFIED,
      includeMember: true,
    });
  });
});

describe("request builders", () => {
  it("each request builder carries baseVersion", async () => {
    await tripTracking.rename({ tripId: "t", title: "New", baseVersion: 7n });
    await tripTracking.addDay({ tripId: "t", baseVersion: 8n, afterDayId: "d1" });
    await tripTracking.removeDay({ tripId: "t", dayId: "d1", baseVersion: 9n });
    await tripTracking.setStopNote({ tripId: "t", stopId: "s", note: "hi", baseVersion: 10n });
    await tripTracking.restoreVersion({ tripId: "t", version: 2n, baseVersion: 11n });
    expect(wire.calls.map((c) => [c.name, c.message.baseVersion])).toEqual([
      ["RenameTrip", 7n],
      ["AddDay", 8n],
      ["RemoveDay", 9n],
      ["SetStopNote", 10n],
      ["RestoreTripVersion", 11n],
    ]);
    expect(wire.calls[0].message).toMatchObject({ title: "New" });
    expect(wire.calls[1].message).toMatchObject({ afterDayId: "d1" });
    expect(wire.calls[4].message).toMatchObject({ version: 2n });
  });

  it("keep, delete and restore send no baseVersion", async () => {
    await tripTracking.setKept("t", true);
    await tripTracking.remove("t");
    await tripTracking.restoreDeleted("t");
    expect(wire.calls.map((c) => c.name)).toEqual([
      "SetTripKept",
      "DeleteTrip",
      "RestoreDeletedTrip",
    ]);
    for (const c of wire.calls) expect("baseVersion" in c.message).toBe(false);
    expect(wire.calls[0].message).toMatchObject({ tripId: "t", kept: true });
  });

  it("listVersions maps rows", async () => {
    wire.respond = () => ({
      versions: [
        {
          version: 4n,
          createdAt: timestampFromDate(new Date("2026-12-01T10:00:00Z")),
          source: "edit",
          summary: "Moved a stop",
        },
      ],
    });
    expect(await tripTracking.listVersions("t")).toEqual([
      {
        version: 4n,
        createdAt: "2026-12-01T10:00:00.000Z",
        source: "edit",
        summary: "Moved a stop",
      },
    ]);
  });
});

const mount = <T>(qc: QueryClient, hook: () => T) => {
  let out!: T;
  const Probe = () => {
    out = hook();
    return null;
  };
  const dispose = render(
    () =>
      createComponent(QueryClientProvider, {
        client: qc,
        get children() {
          return createComponent(Probe, {});
        },
      }),
    document.createElement("div"),
  );
  return { out, dispose };
};

describe("detailMutation", () => {
  it("invalidates lists when a draft becomes kept", async () => {
    const qc = newClient();
    qc.setQueryData(tripKeys.detail("t1"), trip("t1"));
    wire.respond = () =>
      create(TripDraftSchema, {
        id: "t1",
        savedAt: timestampFromDate(new Date("2026-12-02T09:00:00Z")),
      });
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { out, dispose } = mount(qc, () => useReorderStops());
    await out.mutate({ tripId: "t1", dayId: "d", orderedStopIds: [], baseVersion: 3n });
    expect(spy).toHaveBeenCalledWith({ queryKey: tripKeys.list() });
    dispose();
  });

  it("leaves lists alone when savedAt is unchanged", async () => {
    const qc = newClient();
    qc.setQueryData(tripKeys.detail("t1"), trip("t1"));
    wire.respond = () => create(TripDraftSchema, { id: "t1" });
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { out, dispose } = mount(qc, () => useReorderStops());
    await out.mutate({ tripId: "t1", dayId: "d", orderedStopIds: [], baseVersion: 3n });
    expect(spy).not.toHaveBeenCalled();
    dispose();
  });
});

describe("tracking capability", () => {
  it("useDeleteTrip on Unimplemented flips the capability to old", async () => {
    const qc = newClient();
    qc.setQueryData(tripCapabilityKey, "new");
    wire.fail = new ConnectError("nope", Code.Unimplemented);
    const { out, dispose } = mount(qc, () => useDeleteTrip());
    await expect(out.mutate("t1")).rejects.toThrow("nope");
    expect(qc.getQueryData(tripCapabilityKey)).toBe("old");
    dispose();
  });
});

const record = (id: string, tripId?: string): OfflineItinerary => ({
  id,
  cityName: "Lisbon",
  title: id,
  payload: {},
  stopCount: 1,
  savedAt: "2026-12-01T10:00:00Z",
  sourceUrl: "/x",
  tripId,
  tripSnapshot: tripId ? { id: tripId } : undefined,
});

describe("evictTrip", () => {
  it("removes the detail, the offline copy and the row from every list", async () => {
    const qc = newClient();
    const a = trip("a");
    const b = trip("b");
    qc.setQueryData(tripKeys.detail("a"), a);
    qc.setQueryData(tripKeys.versions("a"), []);
    qc.setQueryData(tripKeys.list(), [a, b]);
    qc.setQueryData(tripKeys.listWithMember(), [a, b]);
    qc.setQueryData(tripKeys.listFiltered("kept", false), [a, b]);
    cacheTripOffline(a, USER);
    cacheTripOffline(b, USER);
    await saveItineraryOffline(record("s1", "a"));

    await evictTrip(qc, { ...a, userId: USER });

    expect(qc.getQueryData(tripKeys.detail("a"))).toBeUndefined();
    expect(qc.getQueryData(tripKeys.versions("a"))).toBeUndefined();
    for (const key of [
      tripKeys.list(),
      tripKeys.listWithMember(),
      tripKeys.listFiltered("kept", false),
    ]) {
      expect((qc.getQueryData(key) as Trip[]).map((t) => t.id)).toEqual(["b"]);
    }
    expect(getCachedTrip("a", USER)).toBeUndefined();
    expect(getCachedTrip("b", USER)).toBeDefined();
    expect((await getOfflineItinerary("s1"))?.tripId).toBeUndefined();
  });

  it("an empty userId still removes the signed-in account's offline copy", async () => {
    // A JWT whose payload names USER: the offline cache's own default account.
    const payload = btoa(JSON.stringify({ user_id: USER }));
    setAuthToken(`h.${payload}.s`);
    try {
      const qc = newClient();
      const a = trip("a");
      cacheTripOffline(a, USER);
      await evictTrip(qc, { ...a, userId: "" });
      expect(getCachedTrip("a", USER)).toBeUndefined();
    } finally {
      clearAuthToken();
    }
  });

  it("lists the trip under Recently deleted before the refetch lands", async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } },
    });
    const a = { ...trip("a", "2026-12-01T10:00:00Z"), title: "Lisbon weekend" };
    const x = trip("x");
    qc.setQueryData(tripKeys.detail("a"), a);
    qc.setQueryData(tripKeys.listFiltered("kept", false), [a]);
    qc.setQueryData(tripKeys.listFiltered("deleted", false), [x]);

    const done = evictTrip(qc, { ...a, userId: USER });
    // Synchronously, before any await: no window where the trip is in no list.
    expect(
      (qc.getQueryData(tripKeys.listFiltered("kept", false)) as Trip[]).map((t) => t.id),
    ).toEqual([]);
    expect(
      (qc.getQueryData(tripKeys.listFiltered("deleted", false)) as Trip[]).map((t) => t.id),
    ).toEqual(["a", "x"]);
    await done;
    expect(
      (qc.getQueryData(tripKeys.listFiltered("deleted", false)) as Trip[]).map((t) => t.id),
    ).toEqual(["a", "x"]);
  });
});
