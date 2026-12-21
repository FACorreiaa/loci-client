// @vitest-environment happy-dom
//
// What /itinerary gives the live day: which view is on screen, and what the
// visitor may do there. The page is the real one; the day screen is a stub
// that records its props, and the trip comes from a trip view held by hand.
import "fake-indexeddb/auto";
import { createSignal, flush } from "solid-js";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Trip } from "~/lib/api/trips";
import type { LiveDayProps } from "~/components/liveday/types";

const h = vi.hoisted(() => ({
  signedIn: true,
  trip: undefined as unknown as () => unknown,
  setTrip: undefined as unknown as (t: unknown) => void,
  /** The day screen's props while it is on screen. */
  day: undefined as undefined | Record<string, unknown>,
  /** Whether the server has SetStopLocked and SuggestStopOrder. */
  orderSupport: "old" as "new" | "old" | "unknown",
  /** What the page sent as SetStopLocked. */
  locks: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/api/entitlements", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/entitlements")>()),
  useTripProgress: () => () => false,
}));
vi.mock("@solidjs/router", () => ({
  A: (p: { children?: unknown }) => <a>{p.children as never}</a>,
  useSearchParams: () => [{ sessionId: "S1" }, () => {}],
  useNavigate: () => () => {},
  useLocation: () => ({ pathname: "/itinerary", search: "", hash: "" }),
  useParams: () => ({}),
}));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: () => (h.signedIn ? { id: "u1" } : null),
    isAuthenticated: () => h.signedIn,
  }),
}));
vi.mock("@/lib/hooks/useStreamedRpc", () => ({
  useStreamedRpc: () => ({
    store: {
      data: {
        session_id: "S1",
        itinerary_response: {
          points_of_interest: [{ name: "Castelo", latitude: 1, longitude: 1 }],
        },
      },
      isLoading: false,
      error: null,
      stops: [],
    },
    connect: async () => {},
    setStore: () => {},
  }),
}));
vi.mock("@/lib/itinerary/createTripView", () => ({
  createTripView: () => ({
    trip: () => h.trip(),
    status: () => (h.trip() ? "ready" : "loading"),
    busy: () => false,
    // As the real one: whose trip it is stands in the trip.
    canEdit: () => ((h.trip() as Trip | undefined)?.viewerRole ?? "owner") === "owner",
    refetch: async () => {},
    adopt: (t: unknown) => h.setTrip(t),
    // As the real one: the call is made against the trip as it stands.
    send: (call: (t: Trip) => Promise<Trip>) => call(h.trip() as Trip),
  }),
}));
vi.mock("@/components/trip/TripDayView", async () => {
  const { onCleanup } = await import("solid-js");
  return {
    default: (p: Record<string, unknown>) => {
      h.day = p;
      onCleanup(() => {
        h.day = undefined;
      });
      return <div data-testid="day">{String(p.dayId)}</div>;
    },
  };
});
// Everything the page is apart from that; none of it is looked at here.
vi.mock("@/components/layout/SplitView", () => ({ default: () => <div data-testid="page" /> }));
vi.mock("@/components/features/Map/Map", () => ({ default: () => null }));
vi.mock("@/components/features/Chat/FloatingChat", () => ({ FloatingChat: () => null }));
vi.mock("@/lib/api/llm", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/llm")>()),
  getChatSession: async () => null,
}));
vi.mock("@/lib/api/billing", () => ({ useUserSubscription: () => ({ data: undefined }) }));
vi.mock("@/lib/api/localContext", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/localContext")>()),
  useLocalContext: () => ({ data: undefined }),
}));
// Lock and Best order have their own tests (LiveDay.test.tsx); here only the wiring.
vi.mock("@/lib/api/stop-order", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/stop-order")>()),
  useStopOrderSupport: () => () => h.orderSupport,
  setStopLocked: async (input: Record<string, unknown>) => {
    h.locks.push(input);
    return h.trip();
  },
}));
vi.mock("@/lib/api/trip-capability", () => ({
  useTripTracking: () => () => "new",
  noteTripTrackingUnimplemented: () => {},
}));
vi.mock("~/lib/itinerary/day-starts", () => ({
  createDayStarts: () => () => ({}),
}));

import ItineraryPage from "./index";

const stop = (id: string) => ({ id, name: id, poiId: "", orderIndex: 0, notes: "" });
const makeTrip = (over: object = {}, day2: string[] = []) =>
  ({
    id: "t1",
    version: 1n,
    cityName: "Lisbon",
    stays: [],
    flights: [],
    days: [
      { id: "d1", dayNumber: 1, stops: [stop("s1")] },
      { id: "d2", dayNumber: 2, stops: day2.map(stop) },
    ],
    ...over,
  }) as unknown as Trip;

let host: HTMLDivElement;
let dispose: () => void;
const day = () => h.day as unknown as LiveDayProps | undefined;
const mount = async (trip: Trip) => {
  h.setTrip(trip);
  dispose = render(
    () => (
      <QueryClientProvider client={new QueryClient()}>
        <ItineraryPage />
      </QueryClientProvider>
    ),
    host,
  );
  await vi.waitFor(() => {
    flush();
    expect(host.querySelector('[data-testid="page"]')).not.toBeNull();
  });
};

beforeEach(() => {
  const [trip, setTrip] = createSignal<unknown>(undefined);
  h.trip = trip;
  h.setTrip = (t) => {
    setTrip(() => t);
    flush();
  };
  h.signedIn = true;
  h.orderSupport = "old";
  h.locks = [];
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose();
  host.remove();
});

describe("/itinerary's live day", () => {
  it("opens on the first day with stops", async () => {
    await mount(makeTrip());
    expect(day()?.dayId).toBe("d1");
  });

  it("opens on Overview when no day has stops", async () => {
    const trip = makeTrip();
    (trip.days[0] as { stops: unknown[] }).stops = [];
    await mount(trip);
    expect(day()).toBeUndefined();
  });

  it("stays on the day screen when an empty day is picked", async () => {
    await mount(makeTrip());
    day()!.onDayChange("d2");
    flush();
    expect(day()?.dayId).toBe("d2");
  });
});

const access = async (trip: Trip) => {
  await mount(trip);
  return day()?.access;
};

describe("what the visitor may do on /itinerary's day", () => {
  it("the owner edits", async () => {
    expect(await access(makeTrip({ viewerRole: "owner" }))).toBe("owner");
  });

  it("the owner edits while the profile has not loaded, or never does", async () => {
    h.signedIn = false;
    localStorage.setItem("access_token", "a.b.c");
    expect(await access(makeTrip({ viewerRole: "owner" }))).toBe("owner");
  });

  it("a co-planner and a viewer only read, the profile loaded or not", async () => {
    localStorage.setItem("access_token", "a.b.c");
    for (const viewerRole of ["co_planner", "viewer"]) {
      for (const signedIn of [true, false]) {
        h.signedIn = signedIn;
        const trip = makeTrip({ viewerRole, owner: { id: "u2", username: "ana" } });
        expect(await access(trip), `${viewerRole} ${signedIn}`).toBe("read_only");
        dispose();
      }
    }
    await mount(makeTrip());
  });

  it("someone signed out is asked to sign in", async () => {
    h.signedIn = false;
    const trip = makeTrip({ viewerRole: "viewer", owner: { id: "u2", username: "ana" } });
    expect(await access(trip)).toBe("signed_out");
  });
});

describe("lock and Best order on /itinerary's day", () => {
  it("are off on a server without the calls", async () => {
    await mount(makeTrip());
    expect(day()?.orderTools).toBe(false);
  });

  it("lock against the trip's own version, whatever the caller had", async () => {
    h.orderSupport = "new";
    await mount(makeTrip({ version: 7n }));
    expect(day()?.orderTools).toBe(true);
    await day()!.api.setStopLocked!({ tripId: "t1", stopId: "s1", locked: true, baseVersion: 1n });
    expect(h.locks).toEqual([{ tripId: "t1", stopId: "s1", locked: true, baseVersion: 7n }]);
  });
});
