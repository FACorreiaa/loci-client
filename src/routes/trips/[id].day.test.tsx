// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { createSignal, flush as settle, Show } from "solid-js";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Code, ConnectError } from "@connectrpc/connect";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { expectNoStrays, stubMapbox, type MapboxStub } from "~/test/mapbox-stub";

const h = vi.hoisted(() => ({
  /** The address's query, and every write the page makes to it. */
  search: {} as Record<string, string | undefined>,
  searchWrites: [] as {
    next: Record<string, string | undefined>;
    replace?: boolean;
  }[],
  bump: undefined as unknown as () => void,
  read: undefined as unknown as () => number,
  /** What a call answers with, by method name; the default is a bare trip. */
  answers: {} as Record<string, Record<string, unknown>>,
  signedIn: true,
  capability: "new" as "new" | "old" | "unknown",
  /** Whether the server has SetStopLocked and SuggestStopOrder. */
  orderSupport: "old" as "new" | "old" | "unknown",
  trip: undefined as unknown,
  /** How long the trip's own read takes, in ms: 0 answers at once. */
  tripDelay: 0,
  fetches: 0,
  calls: [] as {
    method: string;
    message: Record<string, unknown>;
    signal?: AbortSignal;
  }[],
  fail: undefined as undefined | Error,
  /** A method whose answer never comes, to look at the page mid-request. */
  hang: undefined as undefined | string,
  /** Lets the last such request through. */
  answerNow: undefined as undefined | (() => void),
  navigate: undefined as unknown as ReturnType<typeof import("vite-plus/test").vi.fn>,
  /** The router's #fragment, which is not always the window's. */
  hash: "",
  /** The trip's open suggestions; undefined while the server has not said. */
  proposals: [] as { id: string; status: string; proposer?: { id: string } }[] | undefined,
  paused: false,
  comments: [] as { id: string; mine: boolean; createdAt: string }[],
  /** Product events, as recorded. */
  events: [] as { event: string; properties?: Record<string, unknown> }[],
  /** Fix my day: the server's switch, and whether it has answered. */
  fixOn: true,
  fixKnown: true,
  /** Every suggestion a co-planner's chip sent. */
  proposed: [] as unknown[],
  /** Trip progress: the server's switch, and whether it has answered. */
  progressOn: false,
  progressKnown: true,
  /** An error a method throws instead of answering, by method name. */
  failOn: {} as Record<string, unknown>,
}));

vi.mock("~/lib/connect-transport", () => ({
  transport: {
    unary: async (
      method: { name: string; output: never },
      signal: AbortSignal | undefined,
      _t: unknown,
      _h: unknown,
      message: Record<string, unknown>,
    ) => {
      h.calls.push({ method: method.name, message, signal });
      if (h.failOn[method.name]) throw h.failOn[method.name];
      if (h.fail) throw h.fail;
      if (h.hang === method.name) {
        await new Promise<void>((r) => {
          h.answerNow = r;
        });
      }
      return {
        stream: false,
        method,
        header: new Headers(),
        trailer: new Headers(),
        message: create(
          method.output,
          (h.answers[method.name] ?? { id: "t1", version: 6n }) as never,
        ),
      };
    },
  },
}));
vi.mock("@solidjs/router", () => ({
  A: (p: { href: string; class?: string; children?: unknown }) => (
    <a href={p.href} class={p.class}>
      {p.children as never}
    </a>
  ),
  useParams: () => ({ id: "t1" }),
  useSearchParams: () => [
    new Proxy(
      {},
      {
        get: (_t, key: string) => {
          h.read();
          return h.search[key];
        },
      },
    ),
    (next: Record<string, string | undefined>, opts?: { replace?: boolean }) => {
      h.searchWrites.push({ next, replace: opts?.replace });
      Object.assign(h.search, next);
      h.bump();
    },
  ],
  useNavigate: () => h.navigate,
  useLocation: () => ({
    get hash() {
      h.read();
      return h.hash;
    },
  }),
}));
// Lock and Best order have their own tests (LiveDay.test.tsx); here only the wiring.
vi.mock("~/lib/api/stop-order", async (orig) => ({
  ...(await orig<typeof import("~/lib/api/stop-order")>()),
  useStopOrderSupport: () => () => h.orderSupport,
}));
vi.mock("~/lib/api/trip-capability", () => ({
  useTripTracking: () => () => h.capability,
}));
vi.mock("~/lib/api/trips", async (orig) => {
  const actual = await orig<typeof import("~/lib/api/trips")>();
  const { useAppQuery } = await import("~/lib/api/authed-query");
  return {
    ...actual,
    useTrip: () =>
      useAppQuery(() => ({
        queryKey: actual.tripKeys.detail("t1"),
        queryFn: async () => {
          h.fetches++;
          if (h.tripDelay) await new Promise((r) => setTimeout(r, h.tripDelay));
          return h.trip as never;
        },
      })),
  };
});
vi.mock("~/lib/analytics", async (orig) => ({
  ...(await orig<typeof import("~/lib/analytics")>()),
  capture: (event: string, properties?: Record<string, unknown>) => {
    h.events.push({ event, properties });
  },
}));
vi.mock("~/contexts/AuthContext", () => ({
  useAuth: () => ({ user: () => (h.signedIn ? { id: "u1" } : undefined) }),
}));
vi.mock("~/lib/api/entitlements", async (orig) => {
  const actual = await orig<typeof import("~/lib/api/entitlements")>();
  return {
    ...actual,
    useFixMyDay: () => () => {
      h.read();
      return h.fixOn;
    },
    useFixMyDayKnown: () => () => {
      h.read();
      return h.fixKnown;
    },
    useTripProgress: () => () => {
      h.read();
      return h.progressOn;
    },
    useTripProgressKnown: () => () => {
      h.read();
      return h.progressKnown;
    },
    noteTripProgressOff: (...args: Parameters<typeof actual.noteTripProgressOff>) => {
      const off = actual.noteTripProgressOff(...args);
      if (off) {
        h.progressOn = false;
        h.bump();
      }
      return off;
    },
  };
});
vi.mock("~/lib/api/billing", () => ({
  useUserSubscription: () => ({ data: undefined }),
}));
vi.mock("~/lib/api/trip-proposals", () => ({
  // Undefined is a question still on its way; `h.paused` one that waits for a connection.
  useTripProposals: (_id: unknown, enabled: () => boolean) => ({
    get data() {
      h.read();
      return enabled() ? h.proposals : undefined;
    },
    get isSuccess() {
      h.read();
      return enabled() && !!h.proposals;
    },
    get isPending() {
      h.read();
      return !enabled() || !h.proposals;
    },
    get fetchStatus() {
      h.read();
      if (!enabled() || h.proposals) return "idle";
      return h.paused ? "paused" : "fetching";
    },
    refetch: () => {},
  }),
  useProposeTripChange: () => ({ mutate: () => {}, isPending: false }),
  proposalKeys: { forTrip: (id: string) => ["proposals", id] },
  proposeTripChange: async (i: unknown) => {
    h.proposed.push(i);
    return {};
  },
}));
vi.mock("~/lib/api/trip-comments", () => ({
  useTripComments: () => ({
    isPending: false,
    isLoadingError: false,
    data: {},
  }),
  flattenCommentPages: () => {
    h.read();
    return { comments: h.comments, hasMore: false };
  },
}));
// mapbox-gl needs WebGL; these tests are about the page around the map.
vi.mock("~/components/features/Map/Map", () => ({ default: () => null }));
vi.mock("~/lib/trip-offline-cache", async (orig) => ({
  ...(await orig<typeof import("~/lib/trip-offline-cache")>()),
  cacheTripOffline: () => {},
}));
vi.mock("~/lib/api/recommendations", async (orig) => ({
  ...(await orig<typeof import("~/lib/api/recommendations")>()),
  recordRecommendationEvents: async () => {},
}));
vi.mock("~/components/trip/TripExportMenu", () => ({ default: () => null }));
vi.mock("~/components/trip/TripChecklists", () => ({ default: () => null }));
vi.mock("~/components/trip/TripPlanPanel", () => ({ default: () => null }));
vi.mock("~/components/trip/StayTransportSection", () => ({
  TripStayTransport: () => null,
}));
vi.mock("~/components/trip/TripMembersBar", () => ({ default: () => null }));
vi.mock("~/components/trip/TripProposals", () => ({ default: () => null }));
vi.mock("~/components/trip/TripComments", () => ({
  default: () => <textarea data-testid="draft" />,
}));
vi.mock("~/components/trip/PlacePicker", () => ({ default: () => null }));
vi.mock("~/components/trip/TripHistorySheet", () => ({
  default: (p: { open: boolean }) => (
    <Show when={p.open}>
      <div>History sheet open</div>
    </Show>
  ),
}));
vi.mock("~/components/social/TripSharePanel", () => ({ default: () => null }));
vi.mock("~/components/features/Globe/TripGlobe", () => ({
  default: () => null,
}));
vi.mock("~/components/flights/FindFlightsDialog", () => ({
  FindFlightsButton: () => null,
}));
vi.mock("~/components/ranking/HowWasIt", () => ({ default: () => null }));
vi.mock("~/components/TripMoney", () => ({ default: () => null }));
vi.mock("~/components/LocalWeather", () => ({ default: () => null }));

import { create } from "@bufbuild/protobuf";
import { TripStopStatus } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { rememberTrip, type Trip } from "~/lib/api/trips";
import { dismissToast, toasts } from "~/lib/toast-store";
import TripEditor from "./[id]";

const [tick, setTick] = createSignal(0);
h.read = tick;
h.bump = () => {
  setTick((n) => n + 1);
  settle();
};

const stop = (id: string, orderIndex: number, over: Record<string, unknown> = {}) => ({
  id,
  name: `Stop ${id}`,
  poiId: "",
  notes: "",
  orderIndex,
  latitude: 38.71 + orderIndex / 100,
  longitude: -9.14,
  ...over,
});
/** A stop ticked done on the server. */
const seen = (id: string, i: number, over = {}) =>
  stop(id, i, { mark: "done", statusAt: "2026-03-03T12:00:00.000Z", ...over });
const day = (n: number, stops: unknown[], over: Record<string, unknown> = {}) => ({
  id: `d${n}`,
  dayNumber: n,
  cityName: "Lisbon",
  stops,
  ...over,
});
const makeTrip = (over: Record<string, unknown> = {}) =>
  ({
    id: "t1",
    userId: "u1",
    title: "Lisbon weekend",
    cityName: "Lisbon",
    version: 5n,
    constraints: {},
    cities: [],
    stays: [],
    flights: [],
    legs: [],
    days: [day(1, [stop("s1", 0), stop("s2", 1), stop("s3", 2)]), day(2, [stop("s4", 0)])],
    ...over,
  }) as unknown as Trip;
/** The same trip as the server answers with it after a save. */
const answer = (version: bigint, order = ["s1", "s2", "s3"]) => ({
  id: "t1",
  version,
  title: "Lisbon weekend",
  cityName: "Lisbon",
  days: [
    {
      id: "d1",
      dayNumber: 1,
      stops: order.map((id, i) => ({ id, name: `Stop ${id}`, orderIndex: i })),
    },
    {
      id: "d2",
      dayNumber: 2,
      stops: [{ id: "s4", name: "Stop s4", orderIndex: 0 }],
    },
  ],
});

let host: HTMLDivElement;
let dispose: () => void;
let qc: QueryClient;
let mapbox: MapboxStub;

const text = () => host.textContent ?? "";
const dayScreen = () => host.querySelector('[data-testid="trip-day"]');
const rows = () =>
  [...host.querySelectorAll("[data-stop-row]")].map((r) => r.getAttribute("data-id"));
const row = (id: string) => host.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
const click = (el: Element | null | undefined) => {
  (el as HTMLElement).click();
  settle();
};
const lockButton = (id: string) =>
  [...row(id).querySelectorAll("button")].find((b) => b.textContent?.includes("its place"));
/** Overview's dot for a stop: pressed when it was walked. */
const walked = (name: string) =>
  [...host.querySelectorAll<HTMLElement>("main button[aria-pressed]")].find((b) =>
    b.getAttribute("aria-label")?.includes(name),
  );
/** A session whose token says who it is; the server is never asked about it. */
const signInAs = (userId: string) =>
  localStorage.setItem("access_token", `x.${btoa(JSON.stringify({ user_id: userId }))}.y`);
/** The ticks waiting on the device. */
const keptMarks = () => Object.keys(localStorage).filter((k) => k.startsWith("loci.liveday.marks"));
const progressText = () => host.querySelector('[data-testid="trip-progress"]')?.textContent ?? "";
const calls = (method: string) => h.calls.filter((c) => c.method === method);
const mount = async () => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  dispose = render(
    () => (
      <QueryClientProvider client={qc}>
        <TripEditor />
      </QueryClientProvider>
    ),
    host,
  );
  await vi.waitFor(() => expect(h.fetches).toBeGreaterThan(0));
};
/** Mounts and waits for the day screen's own chunk and its rows. */
const mountDay = async () => {
  await mount();
  await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0));
};
const mountOverview = async () => {
  await mount();
  await vi.waitFor(() => expect(text()).toContain("Lisbon weekend"));
};

/** Selects a row and removes it: Remove asks once, then does it. */
const removeRow = async (id: string) => {
  row(id).querySelector<HTMLElement>(".ld-name")!.click();
  settle();
  const remove = () =>
    [...row(id).querySelectorAll("button")].find((b) => b.textContent?.includes("Remove"))!;
  remove().click();
  settle();
  remove().click();
  settle();
  await vi.waitFor(() => expect(calls("RemoveStop")).toHaveLength(1), {
    timeout: 3000,
  });
};
const emptied = {
  id: "t1",
  version: 6n,
  title: "Lisbon weekend",
  cityName: "Lisbon",
  days: [
    {
      id: "d1",
      dayNumber: 1,
      stops: [{ id: "s1", name: "Stop s1", orderIndex: 0 }],
    },
    { id: "d2", dayNumber: 2, stops: [] },
  ],
};

const together = { members: [{ userId: "u2", role: "co_planner" }] };
const suggestion = { id: "p1", status: "pending" };
const comment = (id: string, minute: number, mine = false) => ({
  id,
  mine,
  createdAt: `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
});
const overviewTab = () => host.querySelector<HTMLElement>('[data-testid="ld-overview"]')!;
const toOverview = async () => {
  overviewTab().click();
  await vi.waitFor(() => expect(text()).toContain("Lisbon weekend"));
};
const toDay = async () => {
  host.querySelector<HTMLElement>('[data-testid="trip-view-day"]')!.click();
  await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0));
};

/** Types into the composer and answers with a check that it is all still there. */
const writeComment = async () => {
  signInAs("u1");
  h.trip = makeTrip(together);
  h.search = { view: "overview" };
  await mountOverview();
  const draft = host.querySelector<HTMLTextAreaElement>('[data-testid="draft"]')!;
  draft.value = "Shall we book the";
  draft.focus();
  return () => {
    settle();
    expect(host.querySelector('[data-testid="draft"]')).toBe(draft);
    expect(draft.value).toBe("Shall we book the");
    expect(document.activeElement).toBe(draft);
  };
};

// The page loads its two views on demand. Compiling one for the first time can
// take longer than a test waits on a busy CI machine, so that happens here.
beforeAll(async () => {
  await Promise.all([
    import("~/components/trip/TripOverview"),
    import("~/components/liveday/LiveDay"),
  ]);
}, 60_000);

beforeEach(() => {
  // The day screen asks Mapbox for the day's route: answered here, never by Mapbox.
  mapbox = stubMapbox();
  host = document.createElement("div");
  document.body.appendChild(host);
  h.capability = "new";
  h.orderSupport = "old";
  h.trip = makeTrip();
  h.tripDelay = 0;
  h.fetches = 0;
  h.calls = [];
  h.fail = undefined;
  h.hang = undefined;
  h.navigate = vi.fn();
  h.search = {};
  h.searchWrites = [];
  h.answers = {};
  h.signedIn = true;
  h.hash = "";
  h.proposals = [];
  h.paused = false;
  h.comments = [];
  h.events = [];
  h.fixOn = true;
  h.fixKnown = true;
  h.proposed = [];
  h.progressOn = false;
  h.progressKnown = true;
  h.failOn = {};
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/trips/t1");
});
afterEach(() => {
  dispose();
  host.remove();
  document.body.innerHTML = "";
  for (const id of toasts.map((t) => t.id)) dismissToast(id);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expectNoStrays(mapbox);
});

describe("trip page: Day and Overview", () => {
  it("opens on the day screen, on the first day with stops", async () => {
    await mountDay();
    expect(dayScreen()).not.toBeNull();
    expect(rows()).toEqual(["s1", "s2", "s3"]);
    // Overview's page is not drawn under it.
    expect(host.querySelector("main")).toBeNull();
  });

  it("opens on Overview when the trip has no stops", async () => {
    h.trip = makeTrip({ days: [day(1, []), day(2, [])] });
    await mountOverview();
    expect(dayScreen()).toBeNull();
    expect(host.querySelector("main")).not.toBeNull();
  });

  it("opens on Overview on a travel day", async () => {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}T00:00:00.000Z`;
    h.trip = makeTrip({
      days: [day(1, [stop("s1", 0)]), day(2, [stop("s4", 0)], { date: iso, travelDay: true })],
    });
    await mountOverview();
    expect(dayScreen()).toBeNull();
  });

  it("goes where the link says: ?view=overview, ?day=2", async () => {
    h.search = { view: "overview" };
    await mountOverview();
    expect(dayScreen()).toBeNull();
    dispose();

    h.search = { day: "2" };
    await mountDay();
    expect(rows()).toEqual(["s4"]);
  });

  it("keeps a ?swap= link on Overview, also after the param is cleared", async () => {
    h.search = { swap: "s2" };
    await mountOverview();
    await vi.waitFor(() => expect(h.search.swap).toBeUndefined());
    expect(h.search.view).toBe("overview");
    expect(dayScreen()).toBeNull();
  });

  it("opens a #fragment link on Overview, though the address bar is not there yet", async () => {
    // Followed inside the app: the router has moved on, the window has not.
    history.replaceState(null, "", "/trips");
    h.hash = "#comments";
    await mountOverview();
    expect(dayScreen()).toBeNull();
  });

  it("does not take the fragment of the page that was left for its own", async () => {
    history.replaceState(null, "", "/settings#news");
    await mountDay();
    expect(dayScreen()).not.toBeNull();
  });

  it("switches to Overview and back, writing the view into the address", async () => {
    await mountDay();
    host.querySelector<HTMLElement>('[data-testid="ld-overview"]')!.click();
    await vi.waitFor(() => expect(text()).toContain("Lisbon weekend"));
    expect(h.searchWrites.at(-1)?.next).toEqual({ view: "overview" });
    expect(dayScreen()).toBeNull();

    host.querySelector<HTMLElement>('[data-testid="trip-view-day"]')!.click();
    await vi.waitFor(() => expect(dayScreen()).not.toBeNull());
    expect(h.searchWrites.at(-1)?.next).toEqual({ view: "day" });
  });

  it("writes the day into the address when another day is picked", async () => {
    await mountDay();
    host.querySelector<HTMLElement>('[data-day-id="d2"]')!.click();
    await vi.waitFor(() => expect(rows()).toEqual(["s4"]));
    expect(h.searchWrites.at(-1)).toEqual({
      next: { day: "2", view: "day" },
      replace: true,
    });
  });

  it("stays on the day screen when an empty day is picked", async () => {
    h.trip = makeTrip({ days: [day(1, [stop("s1", 0)]), day(2, [])] });
    await mountDay();
    host.querySelector<HTMLElement>('[data-day-id="d2"]')!.click();
    await vi.waitFor(() => expect(rows()).toEqual([]));
    expect(dayScreen()).not.toBeNull();
    expect(host.querySelector("main")).toBeNull();
    expect(host.querySelector('[data-day-id="d2"]')?.getAttribute("aria-selected")).toBe("true");
  });

  it("stays on the day screen when a travel day is picked", async () => {
    h.trip = makeTrip({
      days: [day(1, [stop("s1", 0)]), day(2, [stop("s4", 0)], { travelDay: true })],
    });
    await mountDay();
    host.querySelector<HTMLElement>('[data-day-id="d2"]')!.click();
    await vi.waitFor(() => expect(rows()).toEqual(["s4"]));
    expect(dayScreen()).not.toBeNull();
  });

  it("stays on the day screen when a picked day's last stop is removed", async () => {
    h.answers.RemoveStop = emptied;
    await mountDay();
    host.querySelector<HTMLElement>('[data-day-id="d2"]')!.click();
    await vi.waitFor(() => expect(rows()).toEqual(["s4"]));
    await removeRow("s4");
    await vi.waitFor(() =>
      expect(qc.getQueryData<Trip>(["trips", "detail", "t1"])?.version).toBe(6n),
    );
    settle();
    expect(rows()).toEqual([]);
    expect(dayScreen()).not.toBeNull();
    expect(host.querySelector("main")).toBeNull();
  });

  it("stays on the day screen when the last stop of a day opened by ?day= is removed", async () => {
    h.search = { day: "2" };
    h.answers.RemoveStop = emptied;
    await mountDay();
    expect(rows()).toEqual(["s4"]);
    await removeRow("s4");
    await vi.waitFor(() =>
      expect(qc.getQueryData<Trip>(["trips", "detail", "t1"])?.version).toBe(6n),
    );
    settle();
    expect(rows()).toEqual([]);
    expect(dayScreen()).not.toBeNull();
  });

  it("still opens a link to an empty day on Overview", async () => {
    h.trip = makeTrip({ days: [day(1, [stop("s1", 0)]), day(2, [])] });
    h.search = { day: "2" };
    await mountOverview();
    expect(dayScreen()).toBeNull();
  });

  describe("suggestions and comments", () => {
    it("are counted on Overview", async () => {
      signInAs("u1");
      h.trip = makeTrip(together);
      h.search = { view: "day" };
      h.proposals = [suggestion, { id: "p2", status: "pending" }];
      h.comments = [comment("c1", 1), comment("c2", 2, true)];
      await mountDay();
      expect(overviewTab().textContent).toBe("Overview3");
      expect(overviewTab().getAttribute("aria-label")).toBe(
        "Overview, 2 suggestions and 1 new comment",
      );
    });

    it("are not mentioned when there are none", async () => {
      h.trip = makeTrip(together);
      await mountDay();
      expect(overviewTab().textContent).toBe("Overview");
      expect(overviewTab().hasAttribute("aria-label")).toBe(false);
    });

    it("comments count until Overview has shown them, for this account only", async () => {
      signInAs("u1");
      h.trip = makeTrip(together);
      h.comments = [comment("c1", 1), comment("c2", 2)];
      await mountDay();
      expect(overviewTab().textContent).toBe("Overview2");
      await toOverview();
      await toDay();
      expect(overviewTab().textContent).toBe("Overview");

      h.comments = [...h.comments, comment("c3", 3)];
      h.bump();
      expect(overviewTab().textContent).toBe("Overview1");
      dispose();
      signInAs("u2");
      h.search = {};
      await mountDay();
      expect(overviewTab().textContent).toBe("Overview3");
    });

    it("a plain link opens on Overview when suggestions wait for the owner", async () => {
      h.trip = makeTrip(together);
      h.proposals = [suggestion];
      await mountOverview();
      expect(dayScreen()).toBeNull();
      // From there the day is a tap away, and it stays.
      await toDay();
      expect(overviewTab().textContent).toBe("Overview1");
    });

    it("a link that names a day or the day view opens there all the same", async () => {
      h.trip = makeTrip(together);
      h.proposals = [suggestion];
      for (const search of [{ view: "day" }, { day: "1" }]) {
        h.search = search;
        await mountDay();
        expect(dayScreen()).not.toBeNull();
        dispose();
      }
    });

    it("a co-planner's own suggestions do not send them to Overview", async () => {
      h.trip = makeTrip({
        viewerRole: "co_planner",
        owner: { id: "u2", username: "ana" },
      });
      h.proposals = [suggestion];
      await mountDay();
      expect(overviewTab().textContent).toBe("Overview");
    });

    it("are counted for a co-planner who may apply them, their own left out", async () => {
      h.trip = makeTrip({
        viewerRole: "co_planner",
        owner: { id: "u2", username: "ana" },
        coPlannersMayApply: true,
      });
      h.proposals = [
        { ...suggestion, proposer: { id: "u1" } },
        { ...suggestion, id: "p2", proposer: { id: "u3" } },
      ];
      await mountDay();
      expect(overviewTab().textContent).toBe("Overview1");
    });

    it("waits for the answer rather than changing view under the traveller", async () => {
      h.trip = makeTrip(together);
      h.proposals = undefined;
      await mount();
      await new Promise((r) => setTimeout(r, 50));
      settle();
      expect(dayScreen()).toBeNull();
      expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
      h.proposals = [suggestion];
      h.bump();
      await vi.waitFor(() => expect(text()).toContain("Lisbon weekend"));
      expect(dayScreen()).toBeNull();
    });

    it("opens on the day when the answer takes too long, and stays there when it comes", async () => {
      h.trip = makeTrip(together);
      h.proposals = undefined;
      await mount();
      await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0), {
        timeout: 4000,
      });
      h.proposals = [suggestion];
      h.bump();
      expect(dayScreen()).not.toBeNull();
      expect(overviewTab().textContent).toBe("Overview1");
    });

    it("does not wait for an answer that cannot come: offline", async () => {
      h.trip = makeTrip(together);
      h.proposals = undefined;
      h.paused = true;
      await mount();
      await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0), {
        timeout: 1000,
      });
    });
  });

  it("shows a tick at once, while the server has not answered", async () => {
    h.hang = "MarkStop";
    await mountDay();
    row("s1").querySelector<HTMLElement>(".ld-tick")!.click();
    settle();
    expect(rows()).toEqual(["s2", "s3"]);
    expect(host.querySelector(".ld-fold")?.textContent).toContain("1 done");
    await vi.waitFor(() => expect(calls("MarkStop").length).toBe(1));
    expect(calls("MarkStop")[0].message).toMatchObject({
      tripId: "t1",
      dayId: "d1",
      stopId: "s1",
    });
  });

  it("keeps a saved tick and says so when the day is finished", async () => {
    h.answers.MarkStop = { dayFinished: true, pointsAwarded: 30 };
    h.trip = makeTrip({
      days: [day(1, [stop("s1", 0, { mark: "done" }), stop("s2", 1)]), day(2, [stop("s4", 0)])],
    });
    await mountDay();
    row("s2").querySelector<HTMLElement>(".ld-tick")!.click();
    await vi.waitFor(() =>
      expect(toasts.some((t) => t.title.includes("Day 1 finished · +30"))).toBe(true),
    );
    const cached = qc.getQueryData<Trip>(["trips", "detail", "t1"]);
    expect(cached?.days[0].stops[1].mark).toBe("done");
  });

  it("shows a tick kept from the day screen in Overview, and a choice made there replaces it", async () => {
    signInAs("u1");
    h.fail = new ConnectError("down", Code.Unavailable);
    await mountDay();
    row("s1").querySelector<HTMLElement>(".ld-tick")!.click();
    await vi.waitFor(() => expect(text()).toContain("1 tick kept on this device"));

    host.querySelector<HTMLElement>('[data-testid="ld-overview"]')!.click();
    await vi.waitFor(() => expect(text()).toContain("Lisbon weekend"));
    expect(walked("Stop s1")?.getAttribute("aria-pressed")).toBe("true");
    expect(walked("Stop s2")?.getAttribute("aria-pressed")).toBe("false");

    // Overview tries it too, in vain.
    await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 20));

    // Not walked after all. Back on the day screen nothing sends the old tick.
    h.fail = undefined;
    const before = calls("MarkStop").length;
    walked("Stop s1")!.click();
    settle();
    expect(walked("Stop s1")?.getAttribute("aria-pressed")).toBe("false");
    await vi.waitFor(() => expect(keptMarks()).toEqual([]));
    host.querySelector<HTMLElement>('[data-testid="trip-view-day"]')!.click();
    await vi.waitFor(() => expect(rows()).toEqual(["s1", "s2", "s3"]));
    const sent = calls("MarkStop").slice(before);
    expect(sent.map((c) => [c.message.stopId, c.message.status])).toEqual([
      ["s1", TripStopStatus.OPEN],
    ]);
  });

  it("sends a choice made in Overview after the day screen's tick, never past it", async () => {
    signInAs("u1");
    h.hang = "MarkStop";
    await mountDay();
    row("s1").querySelector<HTMLElement>(".ld-tick")!.click();
    await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(1));
    const first = h.answerNow!;
    // What waits behind it does not wait for ever.
    expect(calls("MarkStop")[0].signal).toBeInstanceOf(AbortSignal);
    h.hang = undefined;
    await toOverview();
    expect(walked("Stop s1")?.getAttribute("aria-pressed")).toBe("true");
    walked("Stop s1")!.click();
    settle();
    expect(walked("Stop s1")?.getAttribute("aria-pressed")).toBe("false");
    await new Promise((r) => setTimeout(r, 20));
    expect(calls("MarkStop")).toHaveLength(1);

    first();
    await vi.waitFor(() => expect(keptMarks()).toEqual([]));
    expect(calls("MarkStop").map((c) => c.message.status)).toEqual([
      TripStopStatus.DONE,
      TripStopStatus.OPEN,
    ]);
    settle();
    expect(walked("Stop s1")?.getAttribute("aria-pressed")).toBe("false");
  });

  describe("a comment being written in Overview", () => {
    it("stays while a tick waits for the server and is tried again", async () => {
      const stillThere = await writeComment();
      h.fail = new ConnectError("down", Code.Unavailable);
      walked("Stop s1")!.click();
      settle();
      expect(walked("Stop s1")?.getAttribute("aria-pressed")).toBe("true");
      await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(1));
      await new Promise((r) => setTimeout(r, 20));
      stillThere();
      for (const tries of [2, 3]) {
        window.dispatchEvent(new Event("offline"));
        settle();
        window.dispatchEvent(new Event("online"));
        settle();
        await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(tries));
        await new Promise((r) => setTimeout(r, 20));
        stillThere();
      }
      expect(walked("Stop s1")?.getAttribute("aria-pressed")).toBe("true");
      expect(keptMarks()).toHaveLength(1);
    });

    it("stays when ticks are saved, the one that finishes the day included", async () => {
      const stillThere = await writeComment();
      expect(text()).not.toContain("Day finished");
      h.answers.MarkStop = { dayFinished: true };
      // What the server answers when the trip is read again after the tick.
      h.trip = makeTrip({
        ...together,
        savedAt: "2026-12-03T10:00:00.000Z",
        updatedAt: "2026-12-03T10:00:00.000Z",
        days: [
          day(1, [stop("s1", 0), stop("s2", 1), stop("s3", 2)]),
          day(2, [stop("s4", 0, { mark: "done" })], {
            completedAt: "2026-12-03T10:00:00.000Z",
          }),
        ],
      });
      const reads = h.fetches;
      walked("Stop s4")!.click();
      settle();
      stillThere();
      await vi.waitFor(() => expect(h.fetches).toBeGreaterThan(reads));
      await vi.waitFor(() => expect(text()).toContain("Day finished"));
      stillThere();
      expect(walked("Stop s4")?.getAttribute("aria-pressed")).toBe("true");
      expect(text()).toContain("1 walked");
    });
  });

  it("says so when the server refuses a tick made in Overview, and puts it back", async () => {
    h.search = { view: "overview" };
    h.fail = new ConnectError("no", Code.PermissionDenied);
    await mountOverview();
    walked("Stop s2")!.click();
    await vi.waitFor(() =>
      expect(toasts.map((t) => t.title).join()).toContain("We couldn't save that tick"),
    );
    settle();
    expect(walked("Stop s2")?.getAttribute("aria-pressed")).toBe("false");
  });

  it("has no lock on a server without the call", async () => {
    await mountDay();
    click(row("s1").querySelector(".ld-name"));
    expect(lockButton("s1")).toBeUndefined();
  });

  it("locks a stop through SetStopLocked, against the page's version", async () => {
    h.orderSupport = "new";
    h.hang = "SetStopLocked";
    await mountDay();
    click(row("s1").querySelector(".ld-name"));
    click(lockButton("s1"));
    expect(row("s1").querySelector(".ld-lock")).not.toBeNull();
    await vi.waitFor(() => expect(calls("SetStopLocked").length).toBe(1), {
      timeout: 2000,
    });
    expect(calls("SetStopLocked")[0].message).toMatchObject({
      tripId: "t1",
      stopId: "s1",
      locked: true,
      baseVersion: 5n,
    });
  });

  it("moves a stop at once, then saves the whole day against the page's version", async () => {
    h.hang = "ReorderStops";
    await mountDay();
    row("s1")
      .querySelector<HTMLElement>('[data-act="grip"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    settle();
    expect(rows()).toEqual(["s2", "s1", "s3"]);
    await vi.waitFor(() => expect(calls("ReorderStops").length).toBe(1), {
      timeout: 2000,
    });
    expect(calls("ReorderStops")[0].message).toMatchObject({
      tripId: "t1",
      dayId: "d1",
      orderedStopIds: ["s2", "s1", "s3"],
      baseVersion: 5n,
    });
    expect(rows()).toEqual(["s2", "s1", "s3"]);
  });

  it("puts a saved order into the one trip Overview edits from", async () => {
    h.answers.ReorderStops = answer(6n, ["s2", "s1", "s3"]);
    await mountDay();
    row("s1")
      .querySelector<HTMLElement>('[data-act="grip"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await vi.waitFor(
      () => expect(qc.getQueryData<Trip>(["trips", "detail", "t1"])?.version).toBe(6n),
      { timeout: 2000 },
    );
    expect(rows()).toEqual(["s2", "s1", "s3"]);
  });

  it("sends a waiting order before it leaves for Overview", async () => {
    h.answers.ReorderStops = answer(6n, ["s2", "s1", "s3"]);
    await mountDay();
    row("s1")
      .querySelector<HTMLElement>('[data-act="grip"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    settle();
    // Straight away, well inside the queue's own delay.
    host.querySelector<HTMLElement>('[data-testid="ld-overview"]')!.click();
    await vi.waitFor(() => expect(text()).toContain("Lisbon weekend"));
    expect(calls("ReorderStops").length).toBe(1);
    expect(qc.getQueryData<Trip>(["trips", "detail", "t1"])?.version).toBe(6n);
  });

  it("is read only for a co-planner and for a viewer", async () => {
    for (const viewerRole of ["co_planner", "viewer"]) {
      h.trip = makeTrip({ viewerRole, owner: { id: "u2", username: "ana" } });
      await mountDay();
      expect(host.querySelectorAll(".ld-handle, .ld-tick").length).toBe(0);
      expect(text()).toContain("Only the trip's owner can tick stops off");
      dispose();
    }
    h.trip = makeTrip();
    await mountDay();
    expect(host.querySelectorAll(".ld-tick").length).toBe(3);
  });

  it("keeps the owner an owner while the profile has not loaded, or never does", async () => {
    // Offline, the API down, or just slow: there is a session but no profile.
    h.signedIn = false;
    localStorage.setItem("access_token", "a.b.c");
    await mountDay();
    expect(host.querySelectorAll(".ld-tick").length).toBe(3);
    expect(host.querySelector('a[href="/auth/signin"]')).toBeNull();
    expect(text()).not.toContain("Sign in");
    const opened = h.events.filter((e) => e.event === "live_day_opened");
    expect(opened).toHaveLength(1);
    expect(opened[0].properties).toMatchObject({ access: "owner" });
  });

  it("is read only, with a way to sign in, for someone signed out", async () => {
    h.signedIn = false;
    await mountDay();
    expect(host.querySelectorAll(".ld-handle, .ld-tick").length).toBe(0);
    expect(host.querySelector('a[href="/auth/signin"]')).not.toBeNull();
  });
});

// ---- Fix my day: chips on today's header, and ?fix= links ----

const isoOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const tomorrow = () => new Date(Date.now() + 86_400_000);
/** Day 1 is today and day 2 is tomorrow. */
const tripWithToday = (over: Record<string, unknown> = {}) =>
  makeTrip({
    days: [
      day(1, [stop("s1", 0), stop("s2", 1), stop("s3", 2)], {
        date: isoOf(new Date()),
      }),
      day(2, [stop("s4", 0)], { date: isoOf(tomorrow()) }),
    ],
    ...over,
  });
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const writes = () =>
  ["FixDay", "ApplyTripAction", "ProposeTripChange"].flatMap((m) => calls(m)).length +
  h.proposed.length;

describe("trip page: Fix my day chips on Overview", () => {
  it("today's header carries the chips; other days do not", async () => {
    h.trip = tripWithToday();
    h.search = { view: "overview" };
    await mountOverview();
    await vi.waitFor(() => expect(q("fix-chips")).not.toBeNull());
    expect(host.querySelectorAll('[data-testid="fix-chips"]')).toHaveLength(1);
    const sections = [...host.querySelectorAll("section")].filter((s) =>
      s.textContent?.includes("Day "),
    );
    const owner = sections.find((s) => s.querySelector('[data-testid="fix-chips"]'));
    expect(owner?.querySelector("h2")?.textContent).toContain("Day 1");
    expect(q("fix-chips")?.textContent).toContain("Fix my day");
    // In the header, after the summary line.
    expect(q("fix-chips")?.closest("header")).not.toBeNull();
  });

  it("a co-planner's chips read 'Suggest a fix'", async () => {
    h.trip = tripWithToday({ owner: { id: "u2" }, viewerRole: "co_planner" });
    h.search = { view: "overview" };
    await mountOverview();
    await vi.waitFor(() => expect(q("fix-chips")).not.toBeNull());
    expect(q("fix-chips")?.textContent).toContain("Suggest a fix");
    expect(q("fix-chips")?.textContent).not.toContain("Fix my day");
  });

  it("a viewer gets no chips, and neither does a travel day", async () => {
    h.trip = tripWithToday({ owner: { id: "u2" }, viewerRole: "viewer" });
    h.search = { view: "overview" };
    await mountOverview();
    expect(q("fix-chips")).toBeNull();
    dispose();
    h.trip = makeTrip({
      days: [
        day(1, [stop("s1", 0)], { date: isoOf(new Date()), travelDay: true }),
        day(2, [stop("s4", 0)], { date: isoOf(tomorrow()) }),
      ],
    });
    await mountOverview();
    expect(q("fix-chips")).toBeNull();
  });

  it("the result row stays after the fixed trip lands in the cache", async () => {
    h.trip = tripWithToday();
    h.search = { view: "overview" };
    h.answers.FixDay = {
      priorVersion: 5n,
      appliedVersion: 6n,
      summary: "Moved your afternoon.",
    };
    await mountOverview();
    await vi.waitFor(() => expect(q("fix-chip-raining")).not.toBeNull());
    click(q("fix-chip-raining"));
    await vi.waitFor(() => expect(q("fix-result")).not.toBeNull());
    expect(calls("FixDay")).toHaveLength(1);

    // The saved trip arrives, and the plan under the header is drawn anew.
    rememberTrip(qc, tripWithToday({ version: 6n, title: "Lisbon weekend, fixed" }));
    settle();
    await vi.waitFor(() => expect(text()).toContain("Lisbon weekend, fixed"));
    expect(q("fix-result")?.textContent).toContain("Moved your afternoon.");
  });
});

const noon = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0);
/** The day screen's tab for day `n`. */
const tab = (n: number) =>
  [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((b) =>
    b.textContent?.startsWith(`Day ${n}`),
  );

describe("trip page: Overview chips stay with the day they were drawn under", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a tap after midnight sends the day the chips sit under", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const today = noon(new Date());
    vi.setSystemTime(today);
    h.trip = tripWithToday();
    h.search = { view: "overview" };
    h.answers.FixDay = {
      priorVersion: 5n,
      appliedVersion: 5n,
      summary: "Nothing to fix.",
    };
    await mountOverview();
    await vi.waitFor(() => expect(q("fix-chip-raining")).not.toBeNull());
    vi.setSystemTime(new Date(today.getTime() + 86_400_000));
    click(q("fix-chip-raining"));
    await vi.waitFor(() => expect(calls("FixDay")).toHaveLength(1));
    expect(calls("FixDay")[0].message.dayId).toBe("d1");
  });

  it("on the trip's last day, the owner's tap after midnight is a fix, never a suggestion", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const today = noon(new Date());
    vi.setSystemTime(today);
    h.trip = makeTrip({
      days: [day(1, [stop("s1", 0), stop("s2", 1)], { date: isoOf(today) })],
    });
    h.search = { view: "overview" };
    h.answers.FixDay = {
      priorVersion: 5n,
      appliedVersion: 5n,
      summary: "Nothing to fix.",
    };
    await mountOverview();
    await vi.waitFor(() => expect(q("fix-chip-raining")).not.toBeNull());
    vi.setSystemTime(new Date(today.getTime() + 86_400_000));
    click(q("fix-chip-raining"));
    await vi.waitFor(() => expect(calls("FixDay")).toHaveLength(1));
    expect(calls("FixDay")[0].message.dayId).toBe("d1");
    expect(h.proposed).toHaveLength(0);
    expect(calls("ProposeTripChange")).toHaveLength(0);
  });
});

describe("trip page: ?fix= links", () => {
  it("a ?fix=rain link opens today's day with Raining pressed and makes no write", async () => {
    h.trip = tripWithToday();
    h.search = { fix: "rain" };
    await mountDay();
    await vi.waitFor(() =>
      expect(q("fix-chip-raining")?.getAttribute("aria-pressed")).toBe("true"),
    );
    expect(writes()).toBe(0);
    // The param is used up with a replace, so a remount does not open it again.
    expect(h.search.fix).toBeUndefined();
    expect(h.search.view).toBe("day");
    expect(h.search.day).toBe("1");
    const taken = h.searchWrites.find((w) => "fix" in w.next);
    expect(taken?.replace).toBe(true);
    expect(taken?.next.fix).toBeUndefined();
  });

  it("?swap=s1&fix=closed opens the closed picker on s1", async () => {
    h.trip = tripWithToday();
    h.search = { swap: "s1", fix: "closed" };
    await mountDay();
    await vi.waitFor(() => expect(q("fix-picker")).not.toBeNull());
    expect(host.querySelector<HTMLInputElement>('input[value="s1"]')?.checked).toBe(true);
    expect(writes()).toBe(0);
    expect(h.search.swap).toBeUndefined();
    expect(h.search.fix).toBeUndefined();
  });

  it("?fix=closed with no swap opens the picker on the next OPEN stop", async () => {
    h.trip = tripWithToday({
      days: [
        day(1, [stop("s1", 0, { mark: "done" }), stop("s2", 1), stop("s3", 2)], {
          date: isoOf(new Date()),
        }),
        day(2, [stop("s4", 0)], { date: isoOf(tomorrow()) }),
      ],
    });
    h.search = { fix: "closed" };
    await mountDay();
    await vi.waitFor(() => expect(q("fix-picker")).not.toBeNull());
    expect(host.querySelector<HTMLInputElement>('input[value="s2"]')?.checked).toBe(true);
    expect(writes()).toBe(0);
  });

  it("a link's picker does not come back after another day and back", async () => {
    h.trip = tripWithToday();
    h.search = { fix: "closed" };
    await mountDay();
    await vi.waitFor(() => expect(q("fix-picker")).not.toBeNull());
    click(tab(2));
    await vi.waitFor(() => expect(h.search.day).toBe("2"));
    expect(q("fix-picker")).toBeNull();
    click(tab(1));
    await vi.waitFor(() => expect(h.search.day).toBe("1"));
    await vi.waitFor(() => expect(q("fix-chips")).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    settle();
    expect(q("fix-picker")).toBeNull();
    expect(writes()).toBe(0);
  });

  it("with the switch off, ?swap=s1&fix=closed opens the swap picker in Overview", async () => {
    h.fixOn = false;
    h.trip = tripWithToday();
    h.search = { swap: "s1", fix: "closed" };
    await mountOverview();
    await vi.waitFor(() => expect(h.search.swap).toBeUndefined());
    expect(h.search.fix).toBeUndefined();
    expect(h.search.view).toBe("overview");
    expect(dayScreen()).toBeNull();
    // As a ?swap= link has always done: the owner is put in edit mode.
    expect(localStorage.getItem("loci.trip.editing.t1")).toBe("1");
    expect(writes()).toBe(0);
  });

  it("a signed-out visitor gets a plain link", async () => {
    h.signedIn = false;
    h.fixOn = false;
    h.trip = tripWithToday();
    h.search = { fix: "rain" };
    await mountDay();
    await vi.waitFor(() => expect(h.search.fix).toBeUndefined());
    expect(q("fix-chips")).toBeNull();
    expect(writes()).toBe(0);
  });

  it("waits for the switch to answer, then takes the link", async () => {
    h.fixKnown = false;
    h.trip = tripWithToday();
    h.search = { fix: "rain" };
    await mount();
    await vi.waitFor(() => expect(h.fetches).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    // Still waiting: nothing is shown, and the param is still there.
    expect(h.search.fix).toBe("rain");
    expect(dayScreen()).toBeNull();
    expect(host.querySelector("main")?.textContent).not.toContain("Lisbon weekend");
    h.fixKnown = true;
    h.bump();
    await vi.waitFor(() =>
      expect(q("fix-chip-raining")?.getAttribute("aria-pressed")).toBe("true"),
    );
    expect(writes()).toBe(0);
  });

  it("a ?fix= link on a trip with no fixable today opens as a plain link", async () => {
    h.trip = makeTrip();
    h.search = { fix: "rain" };
    await mountDay();
    await vi.waitFor(() => expect(h.search.fix).toBeUndefined());
    expect(q("fix-chips")).toBeNull();
    expect(host.querySelector('[aria-pressed="true"][data-testid^="fix-chip"]')).toBeNull();
    expect(writes()).toBe(0);
    // Nothing but the fix param was written.
    expect(h.searchWrites.find((w) => "fix" in w.next)?.next).toEqual({
      fix: undefined,
    });
  });

  it("a stop that is not on today's day makes ?swap=&fix=closed an ordinary swap link", async () => {
    h.trip = tripWithToday();
    h.search = { swap: "s4", fix: "closed" };
    await mountOverview();
    await vi.waitFor(() => expect(h.search.swap).toBeUndefined());
    expect(h.search.view).toBe("overview");
    expect(q("fix-picker")).toBeNull();
    expect(writes()).toBe(0);
  });
});

describe("trip page: progress", () => {
  beforeEach(() => {
    signInAs("u1");
    h.progressOn = true;
    h.search = { view: "overview" };
  });
  it("shows the count, and it moves with a tick before the server answers", async () => {
    h.trip = makeTrip({
      days: [day(1, [seen("s1", 0), stop("s2", 1), stop("s3", 2)])],
    });
    h.hang = "MarkStop";
    await mountOverview();
    expect(progressText()).toContain("1 of 3 seen");
    click(walked("Stop s2"));
    await vi.waitFor(() => expect(progressText()).toContain("2 of 3 seen"));
    h.answerNow?.();
  });
  it("shows the stamp once the trip is finished, and what it earned", async () => {
    h.trip = makeTrip({
      finishedAt: "2026-03-03T12:00:00.000Z",
      days: [
        day(1, [seen("s1", 0), stop("s2", 1, { mark: "skipped" })], {
          completedAt: "2026-03-03T12:00:00.000Z",
        }),
      ],
    });
    h.answers.GetTripProgress = {
      earned: [{ id: "unfinished-business", title: "Unfinished Business" }],
    };
    await mountOverview();
    expect(host.querySelector('[data-testid="trip-stamp"]')?.textContent).toMatch(
      /^Finished \d Mar/,
    );
    expect(progressText()).toContain("1 left");
    await vi.waitFor(() => expect(progressText()).toContain("Earned here: Unfinished Business"));
  });
  it("shows none of it with the switch off, and asks nothing", async () => {
    h.progressOn = false;
    h.trip = makeTrip({ days: [day(1, [seen("s1", 0), stop("s2", 1)])] });
    await mountOverview();
    expect(host.querySelector('[data-testid="trip-progress"]')).toBeNull();
    expect(calls("GetTripProgress")).toHaveLength(0);
    expect(calls("CompleteTripDay")).toHaveLength(0);
  });
  it("someone else's trip shows the count, no Pick up, and asks nothing", async () => {
    h.trip = makeTrip({
      ...together,
      owner: { id: "u2", displayName: "Ana" },
      viewerRole: "co_planner",
      days: [day(1, [seen("s1", 0), stop("s2", 1)])],
    });
    await mountOverview();
    expect(progressText()).toContain("1 of 2 seen");
    expect(progressText()).not.toContain("Pick up");
    expect(calls("GetTripProgress")).toHaveLength(0);
  });
  it("a finishing tick does not redraw Overview", async () => {
    h.trip = makeTrip({ days: [day(1, [seen("s1", 0), stop("s2", 1)])] });
    await mountOverview();
    const title = host.querySelector("h1");
    h.trip = makeTrip({
      finishedAt: "2026-12-17T12:00:00.000Z",
      days: [
        day(1, [seen("s1", 0), seen("s2", 1)], {
          completedAt: "2026-12-17T12:00:00.000Z",
        }),
      ],
    });
    click(walked("Stop s2"));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="trip-stamp"]')).not.toBeNull());
    expect(host.querySelector("h1")).toBe(title);
  });
  it("a finishing tick heals nothing while the trip is read again", async () => {
    h.trip = makeTrip({ days: [day(1, [seen("s1", 0), stop("s2", 1)])] });
    await mountOverview();
    // What the server holds after the tick, read back late.
    h.trip = makeTrip({
      finishedAt: "2026-12-17T12:00:00.000Z",
      days: [day(1, [seen("s1", 0), seen("s2", 1)], { completedAt: "2026-12-17T12:00:00.000Z" })],
    });
    h.tripDelay = 60;
    const reads = h.fetches;
    click(walked("Stop s2"));
    await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(1));
    await vi.waitFor(() => expect(h.fetches).toBeGreaterThan(reads));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="trip-stamp"]')).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    settle();
    expect(calls("CompleteTripDay")).toHaveLength(0);
  });
  it("asks CompleteTripDay once for a trip with nothing left and no finish, and says Trip finished", async () => {
    h.trip = makeTrip({
      days: [day(1, [seen("s1", 0), stop("s2", 1, { mark: "skipped" })])],
    });
    h.answers.CompleteTripDay = { tripCompleted: true };
    // The page reads the trip again after the heal: the server now says it is finished.
    h.answers.GetTrip = { ...answer(6n), title: "Lisbon weekend" };
    await mountOverview();
    await vi.waitFor(() => expect(toasts.map((t) => t.title)).toContain("Trip finished"));
    expect(calls("CompleteTripDay").map((c) => c.message)).toMatchObject([
      { tripId: "t1", dayId: "d1", stopsDone: 0 },
    ]);
    await qc.invalidateQueries();
    settle();
    expect(calls("CompleteTripDay")).toHaveLength(1);
  });
  it("draws no error and switches off when the server answers Unimplemented", async () => {
    h.trip = makeTrip({ days: [day(1, [seen("s1", 0), stop("s2", 1)])] });
    h.failOn.GetTripProgress = new ConnectError("no", Code.Unimplemented);
    // The switch's own query is not mounted here; the entitlements cache is.
    await mountOverview();
    await vi.waitFor(() => expect(calls("GetTripProgress")).toHaveLength(1));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="trip-progress"]')).toBeNull());
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

const twoCities = (over: Record<string, unknown> = {}) =>
  makeTrip({
    days: [
      day(1, [stop("s1", 0), stop("s2", 1, { mark: "skipped" })]),
      day(2, [stop("s4", 0, { latitude: 41.15, longitude: -8.61 })], { cityName: "Porto" }),
    ],
    ...over,
  });
describe("trip page: ?view=left", () => {
  beforeEach(() => {
    signInAs("u1");
    h.progressOn = true;
    h.trip = twoCities();
  });
  it("opens the walk for the owner with the switch on, on the city asked for", async () => {
    h.search = { view: "left", city: "porto" };
    await mountDay();
    expect(text()).toContain("Left to see · Porto");
    expect(rows()).toEqual(["s4"]);
  });
  it("waits for the switch before it draws anything", async () => {
    h.search = { view: "left" };
    h.progressKnown = false;
    h.progressOn = false;
    await mount();
    settle();
    expect(dayScreen()).toBeNull();
    expect(text()).not.toContain("Lisbon weekend");
    h.progressKnown = true;
    h.progressOn = true;
    h.bump();
    await vi.waitFor(() => expect(text()).toContain("Left to see · Lisbon"));
    await vi.waitFor(() => expect(rows()).toEqual(["s1", "s2"]));
  });
  it("is a plain link with the switch off", async () => {
    h.search = { view: "left" };
    h.progressOn = false;
    await mountDay();
    expect(text()).not.toContain("Left to see");
    expect(rows()).toContain("s1"); // day 1, as the same link opens with no ?view=
    // The walk would offer the skipped s2 again; day 1 keeps it folded.
    expect(rows()).not.toContain("s2");
  });
  it("is a plain link for a co-planner", async () => {
    h.search = { view: "left" };
    h.trip = twoCities({
      ...together,
      owner: { id: "u2", displayName: "Ana" },
      viewerRole: "co_planner",
    });
    await mountDay();
    expect(text()).not.toContain("Left to see");
    expect(rows()).not.toContain("s2");
  });
  it("the switch going off while the walk is open leaves a plain link, not an error", async () => {
    h.search = { view: "left" };
    await mountDay();
    h.progressOn = false;
    h.bump();
    await vi.waitFor(() => expect(text()).not.toContain("Left to see"));
    await vi.waitFor(() => expect(rows()).not.toContain("s2"));
    expect(rows()).toContain("s1"); // day 1, as the same link opens with no ?view=
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
  it("Pick up on Overview writes view=left and clears the city", async () => {
    h.trip = twoCities({ days: [day(1, [seen("s1", 0), stop("s2", 1)])] });
    h.search = { view: "overview", city: "porto" };
    await mountOverview();
    click(
      [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Pick up where you left off"),
      ),
    );
    expect(h.searchWrites.at(-1)).toEqual({
      next: { view: "left", city: undefined },
      replace: undefined,
    });
  });
  it("the walk's city lands in the address without a new history entry", async () => {
    h.search = { view: "left" };
    await mountDay();
    expect(h.searchWrites).toContainEqual({ next: { city: "lisbon" }, replace: true });
  });
  it("reports the walk opened once, through its city landing and a tick", async () => {
    h.search = { view: "left" };
    await mountDay();
    await vi.waitFor(() => expect(h.search.city).toBe("lisbon"));
    click(row("s1").querySelector(".ld-tick"));
    await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    settle();
    expect(h.events.filter((e) => e.event === "live_day_opened")).toHaveLength(1);
  });
  it("a tick in the walk is sent with the stop's own day", async () => {
    h.search = { view: "left", city: "porto" };
    await mountDay();
    click(row("s4").querySelector(".ld-tick"));
    await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(1));
    expect(calls("MarkStop")[0].message).toMatchObject({ tripId: "t1", dayId: "d2", stopId: "s4" });
  });
});

const overviewRow = (id: string) => host.querySelector<HTMLElement>(`main [data-stop-id="${id}"]`)!;
const seenLine = () => host.querySelector<HTMLElement>('[data-testid="seen-before"]');
// What the server then holds: the marked stops done from history. The page
// reads the trip again after the mark (answered with the trip returned here,
// once a test puts it in `h.trip`); with nothing left the finish heal then
// asks and reads it again through GetTrip.
const readAfterSeen = (marked: string[]) => {
  const base = answer(6n);
  h.answers.GetTrip = {
    ...base,
    days: base.days.map((d) => ({
      ...d,
      stops: d.stops.map((s) =>
        marked.includes(s.id)
          ? { ...s, status: TripStopStatus.DONE, fromHistory: true }
          : s.id === "s2"
            ? { ...s, status: TripStopStatus.DONE }
            : s.id === "s3"
              ? { ...s, status: TripStopStatus.SKIPPED }
              : s,
      ),
    })),
  };
  const after = (id: string, i: number) =>
    marked.includes(id) ? stop(id, i, { mark: "done", fromHistory: true }) : stop(id, i);
  return makeTrip({
    days: [
      day(1, [after("s1", 0), stop("s2", 1, { mark: "done" }), stop("s3", 2, { mark: "skipped" })]),
      day(2, [after("s4", 0)]),
    ],
  });
};

const finishDialog = () => document.querySelector('[role="dialog"]');
const dialogButton = (label: string) =>
  [...finishDialog()!.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)!;
const tapMarkThemOnly = async () => {
  await vi.waitFor(() => expect(seenLine()).not.toBeNull());
  click(seenLine()!.querySelector("button"));
  settle();
};
/** Taps it, and says yes: marking every place seen before finishes this suite's trip. */
const tapMarkThem = async () => {
  await tapMarkThemOnly();
  await vi.waitFor(() => expect(finishDialog()).not.toBeNull());
  click(dialogButton("Mark and finish"));
};

describe("trip page: been here", () => {
  beforeEach(() => {
    signInAs("u1");
    h.progressOn = true;
    h.search = { view: "overview" };
    h.trip = makeTrip({
      days: [
        day(1, [
          stop("s1", 0),
          stop("s2", 1, { mark: "done" }),
          stop("s3", 2, { mark: "skipped" }),
        ]),
        day(2, [stop("s4", 0)]),
      ],
    });
    h.answers.GetTripProgress = {
      seenBefore: [
        { stopId: "s1", visitedAt: timestampFromDate(new Date("2026-03-14T12:00:00Z")) },
        { stopId: "s2" },
        { stopId: "s3" },
        { stopId: "s4" },
      ],
    };
  });
  it("an open stop seen elsewhere says Been here with the month; a done one never does", async () => {
    await mountOverview();
    await vi.waitFor(() => expect(overviewRow("s1").textContent).toContain("Been here · Mar 2026"));
    expect(overviewRow("s2").textContent).not.toContain("Been here");
    expect(seenLine()!.textContent).toContain("You've already seen 3 of these places.");
  });
  it("sends the ids shown, and the toast counts what the server marked", async () => {
    h.answers.MarkSeenStops = { markedStopIds: ["s1", "s4"] };
    const after = readAfterSeen(["s1", "s4"]);
    await mountOverview();
    h.trip = after;
    await tapMarkThem();
    await vi.waitFor(() => expect(toasts.map((t) => t.title)).toContain("2 marked seen"));
    expect(calls("MarkSeenStops").map((c) => c.message)).toMatchObject([
      { tripId: "t1", stopIds: ["s1", "s3", "s4"] },
    ]);
    expect(overviewRow("s1").textContent).toContain("Seen before");
    expect(overviewRow("s2").textContent).toContain("Walked");
    expect(overviewRow("s3").textContent).not.toContain("Seen before");
  });
  it("Undo reopens exactly the marked stops, each on its own day", async () => {
    h.answers.MarkSeenStops = { markedStopIds: ["s1", "s4"] };
    readAfterSeen(["s1", "s4"]);
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() => expect(toasts.some((t) => t.id === "seen-t1")).toBe(true));
    await toasts.find((t) => t.id === "seen-t1")!.action!.run!();
    settle();
    await vi.waitFor(() => expect(calls("MarkStop")).toHaveLength(2));
    expect(
      calls("MarkStop").map((c) => [c.message.dayId, c.message.stopId, c.message.status]),
    ).toEqual([
      ["d1", "s1", TripStopStatus.OPEN],
      ["d2", "s4", TripStopStatus.OPEN],
    ]);
  });
  it("with nothing marked there is no toast and the line is read again", async () => {
    h.answers.MarkSeenStops = { markedStopIds: [] };
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() => expect(calls("GetTripProgress")).toHaveLength(2));
    expect(toasts).toHaveLength(0);
  });
  it("asks first when the tap would finish the trip, and Cancel sends nothing", async () => {
    h.answers.MarkSeenStops = { markedStopIds: ["s1", "s3", "s4"], tripFinished: true };
    readAfterSeen(["s1", "s3", "s4"]);
    await mountOverview();
    await tapMarkThemOnly();
    await vi.waitFor(() => expect(finishDialog()).not.toBeNull());
    expect(finishDialog()!.textContent).toContain("This will finish your trip");
    expect(calls("MarkSeenStops")).toHaveLength(0);
    click(dialogButton("Cancel"));
    await vi.waitFor(() => expect(finishDialog()).toBeNull());
    expect(calls("MarkSeenStops")).toHaveLength(0);
    await tapMarkThemOnly();
    await vi.waitFor(() => expect(finishDialog()).not.toBeNull());
    click(dialogButton("Mark and finish"));
    await vi.waitFor(() => expect(calls("MarkSeenStops")).toHaveLength(1));
    await vi.waitFor(() => expect(finishDialog()).toBeNull());
  });
  it("does not ask while another stop stays open", async () => {
    h.answers.GetTripProgress = { seenBefore: [{ stopId: "s1" }] };
    h.answers.MarkSeenStops = { markedStopIds: ["s1"] };
    readAfterSeen(["s1"]);
    await mountOverview();
    await tapMarkThemOnly();
    expect(finishDialog()).toBeNull();
    await vi.waitFor(() => expect(calls("MarkSeenStops")).toHaveLength(1));
  });
  it("a finish from the bulk mark says Trip finished once", async () => {
    h.answers.MarkSeenStops = { markedStopIds: ["s1"], tripFinished: true };
    readAfterSeen(["s1"]);
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() => expect(toasts.map((t) => t.title)).toContain("Trip finished"));
    expect(toasts.filter((t) => t.title === "Trip finished")).toHaveLength(1);
    expect(calls("CompleteTripDay")).toHaveLength(0);
  });
  it("a bulk mark that closes the last stops heals nothing while the trip is read again", async () => {
    h.answers.MarkSeenStops = { markedStopIds: ["s1", "s4"], tripFinished: true };
    await mountOverview();
    // What the server holds after the mark, read back late: finished, days stamped.
    const stamped = { completedAt: "2026-12-17T12:00:00.000Z" };
    h.trip = makeTrip({
      finishedAt: "2026-12-17T12:00:00.000Z",
      days: [
        day(
          1,
          [seen("s1", 0, { fromHistory: true }), seen("s2", 1), stop("s3", 2, { mark: "skipped" })],
          stamped,
        ),
        day(2, [seen("s4", 0, { fromHistory: true })], stamped),
      ],
    });
    h.tripDelay = 60;
    const reads = h.fetches;
    await tapMarkThem();
    await vi.waitFor(() => expect(toasts.map((t) => t.title)).toContain("Trip finished"));
    await vi.waitFor(() => expect(h.fetches).toBeGreaterThan(reads));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="trip-stamp"]')).not.toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    settle();
    expect(calls("CompleteTripDay")).toHaveLength(0);
    expect(toasts.filter((t) => t.title === "Trip finished")).toHaveLength(1);
  });
  it("Unimplemented hides the line and the suffixes at once, with no toast", async () => {
    h.failOn = { MarkSeenStops: new ConnectError("off", Code.Unimplemented) };
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() => expect(seenLine()).toBeNull());
    expect(text()).not.toContain("Been here");
    expect(toasts).toHaveLength(0);
  });
  it("another failure says so and changes nothing", async () => {
    h.failOn = { MarkSeenStops: new ConnectError("x", Code.Internal) };
    await mountOverview();
    await tapMarkThem();
    await vi.waitFor(() =>
      expect(toasts.map((t) => t.title)).toContain(
        "We couldn't mark those places. Nothing was changed.",
      ),
    );
    expect(overviewRow("s1").textContent).not.toContain("Seen before");
  });
  it("with the switch off a stop ticked from history reads Walked, not Seen before", async () => {
    h.progressOn = false;
    h.trip = makeTrip({
      days: [day(1, [seen("s1", 0, { fromHistory: true }), stop("s2", 1)])],
    });
    await mountOverview();
    expect(overviewRow("s1").textContent).toContain("Walked");
    expect(overviewRow("s1").textContent).not.toContain("Seen before");
  });
  it("a co-planner sees none of it, and nothing is asked", async () => {
    h.trip = {
      ...(h.trip as object),
      ...together,
      owner: { id: "u2", displayName: "Ana" },
      viewerRole: "co_planner",
    };
    await mountOverview();
    expect(seenLine()).toBeNull();
    expect(text()).not.toContain("Been here");
    expect(calls("GetTripProgress")).toHaveLength(0);
  });
});
