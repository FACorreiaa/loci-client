// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { Show } from "solid-js";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Code, ConnectError } from "@connectrpc/connect";

const h = vi.hoisted(() => ({
  capability: "new" as "new" | "old" | "unknown",
  trip: undefined as unknown,
  fetches: 0,
  calls: [] as { method: string; message: Record<string, unknown> }[],
  fail: undefined as undefined | Error,
  /** A method whose answer never comes, to look at the page mid-request. */
  hang: undefined as undefined | string,
  navigate: undefined as unknown as ReturnType<typeof import("vite-plus/test").vi.fn>,
}));

vi.mock("~/lib/api/entitlements", async (orig) => ({
  ...(await orig<typeof import("~/lib/api/entitlements")>()),
  useTripProgress: () => () => false,
}));
vi.mock("~/lib/connect-transport", () => ({
  transport: {
    unary: async (
      method: { name: string; output: never },
      _s: unknown,
      _t: unknown,
      _h: unknown,
      message: Record<string, unknown>,
    ) => {
      h.calls.push({ method: method.name, message });
      if (h.fail) throw h.fail;
      if (h.hang === method.name) await new Promise(() => {});
      return {
        stream: false,
        method,
        header: new Headers(),
        trailer: new Headers(),
        message: create(method.output, { id: "t1", version: 6n } as never),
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
  // These are Overview's controls; the day screen has its own test file.
  useSearchParams: () => [{ view: "overview" }, () => {}],
  useNavigate: () => h.navigate,
  useLocation: () => ({ hash: "" }),
}));
// Lock and Best order have their own tests (LiveDay.test.tsx); here the server has neither.
vi.mock("~/lib/api/stop-order", async (orig) => ({
  ...(await orig<typeof import("~/lib/api/stop-order")>()),
  useStopOrderSupport: () => () => "old",
}));
vi.mock("~/lib/api/trip-capability", () => ({ useTripTracking: () => () => h.capability }));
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
          return h.trip as never;
        },
      })),
  };
});
vi.mock("~/contexts/AuthContext", () => ({ useAuth: () => ({ user: () => ({ id: "u1" }) }) }));
vi.mock("~/lib/api/billing", () => ({ useUserSubscription: () => ({ data: undefined }) }));
vi.mock("~/lib/api/trip-proposals", () => ({
  useTripProposals: () => ({ data: [], isSuccess: true, refetch: () => {} }),
  useProposeTripChange: () => ({ mutate: () => {}, isPending: false }),
}));
vi.mock("~/lib/api/trip-comments", () => ({
  useTripComments: () => ({ isPending: true, isLoadingError: false }),
  flattenCommentPages: () => ({ comments: [], hasMore: false }),
}));
vi.mock("~/lib/api/gamification", () => ({ useMarkStop: () => ({ mutate: () => {} }) }));
vi.mock("~/lib/trip-offline-cache", async (orig) => ({
  ...(await orig<typeof import("~/lib/trip-offline-cache")>()),
  cacheTripOffline: () => {},
}));
vi.mock("~/lib/api/recommendations", () => ({ recordRecommendationEvents: async () => {} }));
vi.mock("~/components/trip/TripExportMenu", () => ({ default: () => null }));
vi.mock("~/components/trip/TripChecklists", () => ({ default: () => null }));
vi.mock("~/components/trip/TripPlanPanel", () => ({ default: () => null }));
vi.mock("~/components/trip/StayTransportSection", () => ({ TripStayTransport: () => null }));
vi.mock("~/components/trip/TripMembersBar", () => ({ default: () => null }));
vi.mock("~/components/trip/TripProposals", () => ({ default: () => null }));
vi.mock("~/components/trip/TripComments", () => ({ default: () => null }));
vi.mock("~/components/trip/PlacePicker", () => ({ default: () => null }));
vi.mock("~/components/trip/TripHistorySheet", () => ({
  default: (p: { open: boolean }) => (
    <Show when={p.open}>
      <div>History sheet open</div>
    </Show>
  ),
}));
vi.mock("~/components/social/TripSharePanel", () => ({ default: () => null }));
vi.mock("~/components/features/Globe/TripGlobe", () => ({ default: () => null }));
vi.mock("~/components/flights/FindFlightsDialog", () => ({ FindFlightsButton: () => null }));
vi.mock("~/components/ranking/HowWasIt", () => ({ default: () => null }));
vi.mock("~/components/TripMoney", () => ({ default: () => null }));
vi.mock("~/components/LocalWeather", () => ({ default: () => null }));

import { create } from "@bufbuild/protobuf";
import type { Trip } from "~/lib/api/trips";
import { dismissToast, toasts } from "~/lib/toast-store";
import TripEditor from "./[id]";

const stop = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Stop ${id}`,
  orderIndex: 0,
  ...over,
});
const day = (n: number, stops: unknown[]) => ({
  id: `d${n}`,
  dayNumber: n,
  cityName: "Lisbon",
  stops,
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
    days: [day(1, [stop("s1", { userNote: "Book ahead" })]), day(2, [stop("s2"), stop("s3")])],
    ...over,
  }) as unknown as Trip;

let host: HTMLDivElement;
let dispose: () => void;
let qc: QueryClient;

const flush = () => new Promise((r) => setTimeout(r, 10));
const text = () => host.textContent ?? "";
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
  await vi.waitFor(() => expect(text()).toContain("Lisbon weekend"));
};
const press = (el: Element, key: string) => {
  el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  if (key === "Enter") {
    el.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
  }
};
const items = () => [...document.body.querySelectorAll('[role="menuitem"]')];
const item = (label: string) => items().find((e) => e.textContent?.trim() === label) as HTMLElement;
const openMenu = async (trigger: Element) => {
  press(trigger, "ArrowDown");
  await vi.waitFor(() => expect(items().length).toBeGreaterThan(0));
  await flush();
};
const choose = async (label: string) => {
  const el = item(label);
  expect(el, `menu item ${label}`).toBeDefined();
  el.focus();
  press(el, "Enter");
  await flush();
};
const closeAllMenus = () =>
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
const more = () => host.querySelector('[aria-label="More"]');
const stopMenu = (name: string) => host.querySelector(`[aria-label="Actions for ${name}"]`)!;
const button = (label: string) =>
  [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  h.capability = "new";
  h.trip = makeTrip();
  h.fetches = 0;
  h.calls = [];
  h.fail = undefined;
  h.hang = undefined;
  h.navigate = vi.fn();
  localStorage.clear();
});
afterEach(() => {
  dispose();
  host.remove();
  document.body.innerHTML = "";
  for (const id of toasts.map((t) => t.id)) dismissToast(id);
  vi.restoreAllMocks();
});

describe("trip editor tracking controls", () => {
  it("the owner on a new server gets a More menu with Rename, History and Delete trip", async () => {
    await mount();
    await openMenu(more()!);
    expect(items().map((e) => e.textContent?.trim())).toEqual(["Rename", "History", "Delete trip"]);
    await choose("History");
    await vi.waitFor(() => expect(document.body.textContent).toContain("History sheet open"));
  });

  it("an old server hides rename, days, notes and history", async () => {
    h.capability = "old";
    localStorage.setItem("loci.trip.editing.t1", "1");
    await mount();
    expect(more()).toBeNull();
    expect(button("Add day")).toBeUndefined();
    expect(host.querySelector('[aria-label="Remove day 1"]')).toBeNull();
    await openMenu(stopMenu("Stop s1"));
    expect(items().map((e) => e.textContent?.trim())).not.toContain("Edit note");
    expect(items().map((e) => e.textContent?.trim())).not.toContain("Add note");
  });

  it("a co-planner sees a note read-only and no More menu", async () => {
    h.trip = makeTrip({ owner: { id: "u2", displayName: "Ana" }, viewerRole: "co_planner" });
    await mount();
    expect(text()).toContain("Book ahead");
    expect(host.querySelector("textarea")).toBeNull();
    expect(more()).toBeNull();
    await openMenu(stopMenu("Stop s1"));
    expect(items().map((e) => e.textContent?.trim())).not.toContain("Edit note");
  });

  it("day controls are hidden on a multi-city trip", async () => {
    h.trip = makeTrip({ cities: [{ id: "c1" }, { id: "c2" }] });
    localStorage.setItem("loci.trip.editing.t1", "1");
    await mount();
    expect(button("Add day")).toBeUndefined();
    expect(host.querySelector('[aria-label="Remove day 1"]')).toBeNull();
  });

  it("add day passes the last day's id and the current version", async () => {
    localStorage.setItem("loci.trip.editing.t1", "1");
    await mount();
    button("Add day")!.click();
    await flush();
    expect(h.calls.filter((c) => c.method === "AddDay").map((c) => c.message)).toMatchObject([
      { tripId: "t1", afterDayId: "d2", baseVersion: 5n },
    ]);
  });

  it("remove day confirms with the stop count before calling the server", async () => {
    localStorage.setItem("loci.trip.editing.t1", "1");
    await mount();
    (host.querySelector('[aria-label="Remove day 2"]') as HTMLElement).click();
    await flush();
    expect(text()).toContain("Remove day 2 and its 2 stops?");
    expect(h.calls.filter((c) => c.method === "RemoveDay")).toHaveLength(0);
    button("Remove")!.click();
    await flush();
    expect(h.calls.filter((c) => c.method === "RemoveDay").map((c) => c.message)).toMatchObject([
      { tripId: "t1", dayId: "d2", baseVersion: 5n },
    ]);
  });

  it("remove day closes its confirmation at once, not when the server answers", async () => {
    // Solid 2 holds a write made in the same frame as a mutation until the
    // mutation settles; the confirmation must not wait on the request.
    h.hang = "RemoveDay";
    localStorage.setItem("loci.trip.editing.t1", "1");
    await mount();
    (host.querySelector('[aria-label="Remove day 2"]') as HTMLElement).click();
    await flush();
    expect(text()).toContain("Remove day 2 and its 2 stops?");
    button("Remove")!.click();
    await flush();
    expect(h.calls.filter((c) => c.method === "RemoveDay")).toHaveLength(1);
    expect(text()).not.toContain("Remove day 2 and its 2 stops?");
  });

  it("remove day is disabled on the last day", async () => {
    h.trip = makeTrip({ days: [day(1, [stop("s1")])] });
    localStorage.setItem("loci.trip.editing.t1", "1");
    await mount();
    const btn = host.querySelector('[aria-label="Remove day 1"]') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it("a note is saved once on blur through SetStopNote", async () => {
    await mount();
    await openMenu(stopMenu("Stop s2"));
    await choose("Add note");
    const ta = host.querySelector("textarea")!;
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    ta.value = "Try the tart";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(h.calls.filter((c) => c.method === "SetStopNote")).toHaveLength(0);
    ta.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await flush();
    expect(h.calls.filter((c) => c.method === "SetStopNote").map((c) => c.message)).toMatchObject([
      { tripId: "t1", stopId: "s2", note: "Try the tart", baseVersion: 5n },
    ]);
  });

  it("a stale version on a note edit refetches and shows the conflict banner", async () => {
    await mount();
    const before = h.fetches;
    h.fail = new ConnectError("stale", Code.FailedPrecondition);
    // Another device saved: the refetch brings a new trip object and version.
    h.trip = makeTrip({ version: 6n });
    await openMenu(stopMenu("Stop s2"));
    await choose("Add note");
    const ta = host.querySelector("textarea")!;
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    ta.value = "Try the tart";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await vi.waitFor(() => expect(text()).toContain("This trip changed on another device"));
    await vi.waitFor(() => expect(h.fetches).toBeGreaterThan(before));
    // The rows were rebuilt for the new trip; the typed note is still there to re-apply.
    await vi.waitFor(() =>
      expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("Try the tart"),
    );
  });

  it("rename opens with the current title and a stale rename shows the banner", async () => {
    await mount();
    await openMenu(more()!);
    await choose("Rename");
    await vi.waitFor(() => expect(document.body.textContent).toContain("Rename trip"));
    h.fail = new ConnectError("stale", Code.FailedPrecondition);
    h.trip = makeTrip({ version: 6n });
    const input = document.body.querySelector("#rename-trip-title") as HTMLInputElement;
    expect(input.value).toBe("Lisbon weekend");
    input.value = "Porto weekend";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    button("Save")!.click();
    await vi.waitFor(() => expect(text()).toContain("This trip changed on another device"));
    await vi.waitFor(() => expect(h.fetches).toBeGreaterThan(1));
    await flush();
    // The dialog survived the new trip: typed title and its own message are intact.
    expect(document.body.textContent).toContain("This trip changed. Try again.");
    expect((document.body.querySelector("#rename-trip-title") as HTMLInputElement).value).toBe(
      "Porto weekend",
    );
  });

  it("delete confirms, then navigates to /trips after the delete resolves", async () => {
    await mount();
    await openMenu(more()!);
    await choose("Delete trip");
    await vi.waitFor(() => expect(button("Delete")).toBeDefined());
    expect(h.calls.filter((c) => c.method === "DeleteTrip")).toHaveLength(0);
    button("Delete")!.click();
    await vi.waitFor(() => expect(h.navigate).toHaveBeenCalledWith("/trips"));
    expect(h.calls.filter((c) => c.method === "DeleteTrip")).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ title: "Trip deleted", action: { label: "Undo" } });
  });

  it("remove day confirmation survives a conflict refetch", async () => {
    localStorage.setItem("loci.trip.editing.t1", "1");
    await mount();
    (host.querySelector('[aria-label="Remove day 2"]') as HTMLElement).click();
    await flush();
    h.trip = makeTrip({ version: 6n });
    await qc.refetchQueries({ queryKey: ["trips", "detail", "t1"] });
    await flush();
    expect(text()).toContain("Remove day 2 and its 2 stops?");
  });

  it("a one-stop day reads 'its 1 stop'", async () => {
    h.trip = makeTrip({ days: [day(1, [stop("s1")]), day(2, [stop("s2")])] });
    localStorage.setItem("loci.trip.editing.t1", "1");
    await mount();
    (host.querySelector('[aria-label="Remove day 2"]') as HTMLElement).click();
    await flush();
    expect(text()).toContain("Remove day 2 and its 1 stop?");
  });

  it("a non-conflict note failure says so and keeps the text", async () => {
    await mount();
    h.fail = new ConnectError("boom", Code.Internal);
    await openMenu(stopMenu("Stop s2"));
    await choose("Add note");
    const ta = host.querySelector("textarea")!;
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    ta.value = "Try the tart";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await vi.waitFor(() =>
      expect(toasts.map((t) => t.title)).toContain("Could not save the note. Try again."),
    );
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Try the tart");
  });

  it("an opened note editor closes on an unchanged blur and on Escape", async () => {
    await mount();
    await openMenu(stopMenu("Stop s2"));
    await choose("Add note");
    let ta = host.querySelector("textarea")!;
    ta.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    ta.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await vi.waitFor(() => expect(host.querySelector("textarea")).toBeNull());
    expect(h.calls.filter((c) => c.method === "SetStopNote")).toHaveLength(0);

    closeAllMenus();
    await openMenu(stopMenu("Stop s3"));
    await choose("Add note");
    ta = host.querySelector("textarea")!;
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await vi.waitFor(() => expect(host.querySelector("textarea")).toBeNull());
  });

  it("a failed delete stays on the page", async () => {
    await mount();
    h.fail = new ConnectError("boom", Code.Internal);
    await openMenu(more()!);
    await choose("Delete trip");
    await vi.waitFor(() => expect(button("Delete")).toBeDefined());
    button("Delete")!.click();
    await vi.waitFor(() => expect(toasts[0]?.title).toBe("Could not delete the trip"));
    expect(h.navigate).not.toHaveBeenCalled();
  });
});
