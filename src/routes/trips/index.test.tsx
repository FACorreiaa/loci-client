// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { TripListFilter } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";

vi.mock("~/lib/connect-transport", () => ({ transport: {} }));

const h = vi.hoisted(() => ({
  capability: "new" as "new" | "old" | "unknown",
  progressOn: false,
  filterParam: undefined as string | undefined,
  resetParam: () => {},
  requests: [] as { filter: unknown; includeMember: boolean }[],
  db: {
    kept: [] as unknown[],
    drafts: [] as unknown[],
    deleted: [] as unknown[],
    all: [] as unknown[],
  },
}));

vi.mock("@solidjs/router", async () => {
  const { createSignal } = await import("solid-js");
  const [param, setParam] = createSignal<string | undefined>(undefined);
  h.resetParam = () => setParam(undefined);
  return {
    A: (p: { href: string; class?: string; children?: unknown }) => (
      <a href={p.href} class={p.class}>
        {p.children as never}
      </a>
    ),
    useSearchParams: () => [
      {
        get filter() {
          return param() ?? h.filterParam;
        },
      },
      (next: { filter?: string }) => setParam(next.filter),
    ],
  };
});
vi.mock("~/lib/api/trip-capability", () => ({ useTripTracking: () => () => h.capability }));
vi.mock("~/lib/api/entitlements", async (orig) => ({
  ...(await orig<typeof import("~/lib/api/entitlements")>()),
  useTripProgress: () => () => h.progressOn,
}));
vi.mock("~/components/features/Globe/TripGlobe", () => ({ default: () => null }));
vi.mock("~/components/recap/YearInReviewBanner", () => ({ default: () => null }));
vi.mock("~/lib/api/trips", async (orig) => {
  const actual = await orig<typeof import("~/lib/api/trips")>();
  const { useAppQuery } = await import("~/lib/api/authed-query");
  return {
    ...actual,
    // The real hook needs auth; run the real request builder and a real query.
    useTrips: (opts: { includeMember?: boolean; filter?: "kept" | "drafts" | "deleted" } = {}) =>
      useAppQuery(() => ({
        queryKey: opts.filter
          ? actual.tripKeys.listFiltered(opts.filter, opts.includeMember ?? false)
          : actual.tripKeys.listWithMember(),
        queryFn: async () => {
          const req = actual.listTripsRequest(opts);
          h.requests.push({ filter: req.filter, includeMember: req.includeMember });
          return (opts.filter ? h.db[opts.filter] : h.db.all) as never;
        },
      })),
  };
});

import { tripTracking, type Trip } from "~/lib/api/trips";
import { dismissToast, toasts } from "~/lib/toast-store";
import TripsList from "./index";

const trip = (id: string, over: Record<string, unknown> = {}) =>
  ({
    id,
    title: `Trip ${id}`,
    cityName: "Lisbon",
    days: [{}],
    version: 2n,
    updatedAt: "2026-12-01T10:00:00Z",
    savedAt: "2026-12-01T10:00:00Z",
    ...over,
  }) as unknown as Trip;

const dayOf = (marks: string[]) => ({
  id: "d1",
  dayNumber: 1,
  stops: marks.map((mark, i) => ({ id: `s${i}`, mark })),
});

let host: HTMLDivElement;
let dispose: () => void;

// The app's client keeps data fresh for five minutes; a test client must too,
// or a refetch that only happens because nothing is cached passes for a fix.
const mount = () => {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
  });
  dispose = render(
    () => (
      <QueryClientProvider client={qc}>
        <TripsList />
      </QueryClientProvider>
    ),
    host,
  );
  return qc;
};
const flush = () => new Promise((r) => setTimeout(r, 10));
const text = () => host.textContent ?? "";
const chip = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

const findItem = (label: string) =>
  [...document.body.querySelectorAll('[role="menuitem"]')].find(
    (e) => e.textContent?.trim() === label,
  ) as HTMLElement | undefined;
const findDelete = () => findItem("Delete");

/** Opens the first row's menu and picks `label` the way a keyboard user does. */
const pickFromMenu = async (label: string) => {
  const trigger = host.querySelector('[aria-label="Trip actions"]') as HTMLElement;
  trigger.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
  );
  await vi.waitFor(() => expect(findItem(label)).toBeDefined());
  const item = findItem(label)!;
  item.focus();
  item.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
  item.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true, cancelable: true }));
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  h.capability = "new";
  h.progressOn = false;
  h.filterParam = undefined;
  h.resetParam();
  h.requests = [];
  h.db = {
    kept: [trip("a"), trip("b")],
    drafts: [trip("d", { savedAt: undefined })],
    deleted: [trip("x")],
    all: [trip("a"), trip("b")],
  };
});
afterEach(() => {
  dispose();
  host.remove();
  document.body.innerHTML = "";
  for (const id of toasts.map((t) => t.id)) dismissToast(id);
  vi.restoreAllMocks();
});

describe("My trips", () => {
  it("chips are hidden and the list is unfiltered on an old server", async () => {
    h.capability = "old";
    mount();
    await flush();
    expect(chip("Kept")).toBeUndefined();
    expect(chip("Drafts")).toBeUndefined();
    expect(h.requests).toEqual([{ filter: TripListFilter.UNSPECIFIED, includeMember: true }]);
    expect(host.querySelector('[aria-label="Trip actions"]')).toBeNull();
    expect(host.querySelectorAll('a[href^="/trips/"]')).toHaveLength(2);
  });

  it("shows the globe only when a trip has somewhere to plot", async () => {
    mount();
    await flush();
    expect(host.querySelector("#trips-globe-heading")).toBeNull();
    dispose();
    h.db.kept = [trip("a", { days: [{ stops: [], cityLat: 38.7, cityLon: -9.1 }] })];
    mount();
    await flush();
    expect(host.querySelector("#trips-globe-heading")).not.toBeNull();
  });

  it("the kept chip requests the KEPT filter", async () => {
    mount();
    await flush();
    expect(chip("Kept")).toBeDefined();
    expect(chip("Recently deleted")).toBeDefined();
    expect(h.requests).toContainEqual({ filter: TripListFilter.KEPT, includeMember: true });
  });

  it("the drafts chip requests the DRAFTS filter", async () => {
    mount();
    await flush();
    chip("Drafts")!.click();
    await flush();
    expect(h.requests).toContainEqual({ filter: TripListFilter.DRAFTS, includeMember: true });
    expect(text()).toContain("Trip d");
  });

  it("member rows have no menu", async () => {
    h.db.kept = [trip("own"), trip("shared", { owner: { id: "u2", displayName: "Ana" } })];
    mount();
    await flush();
    expect(text()).toContain("Planning with Ana");
    expect(host.querySelectorAll('[aria-label="Trip actions"]')).toHaveLength(1);
  });

  it("delete removes the row and Undo calls restoreDeleted", async () => {
    const remove = vi.spyOn(tripTracking, "remove").mockImplementation(async (id) => {
      h.db.kept = h.db.kept.filter((t) => (t as Trip).id !== id);
    });
    const restore = vi.spyOn(tripTracking, "restoreDeleted").mockResolvedValue(trip("a"));
    mount();
    await flush();
    expect(text()).toContain("Trip a");

    const trigger = host.querySelector('[aria-label="Trip actions"]') as HTMLElement;
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => expect(findDelete()).toBeDefined());
    const del = findDelete()!;
    del.focus();
    del.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    del.dispatchEvent(
      new KeyboardEvent("keyup", { key: "Enter", bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => expect(toasts).toHaveLength(1));

    expect(remove).toHaveBeenCalledWith("a");
    await vi.waitFor(() => expect(text()).not.toContain("Trip a"));
    expect(toasts[0]).toMatchObject({ title: "Trip deleted", action: { label: "Undo" } });
    await toasts[0].action!.run!();
    expect(restore).toHaveBeenCalledWith("a");
  });

  it("Move to drafts moves the row from Kept to Drafts", async () => {
    const setKept = vi.spyOn(tripTracking, "setKept").mockImplementation(async (id, kept) => {
      expect(kept).toBe(false);
      const row = h.db.kept.find((t) => (t as Trip).id === id) as Trip;
      h.db.kept = h.db.kept.filter((t) => t !== row);
      const draft = { ...row, savedAt: undefined } as Trip;
      h.db.drafts = [draft, ...h.db.drafts];
      return draft;
    });
    mount();
    await flush();
    expect(text()).toContain("Trip a");

    await pickFromMenu("Move to drafts");
    await vi.waitFor(() => expect(setKept).toHaveBeenCalledWith("a", false));
    await vi.waitFor(() => expect(text()).not.toContain("Trip a"));
    expect(text()).toContain("Trip b");

    chip("Drafts")!.click();
    await vi.waitFor(() => expect(text()).toContain("Trip a"));
  });

  it("only a row with a menu makes room for it", async () => {
    h.capability = "old";
    mount();
    await flush();
    // Today's card on an old server: no padding for a menu that is not there.
    expect(host.querySelectorAll("li")).toHaveLength(2);
    expect(host.querySelectorAll(".pr-10")).toHaveLength(0);
    dispose();
    host.innerHTML = "";

    h.capability = "new";
    h.db.kept = [trip("own"), trip("shared", { owner: { id: "u2", displayName: "Ana" } })];
    mount();
    await flush();
    expect(host.querySelectorAll('[aria-label="Trip actions"]')).toHaveLength(1);
    expect(host.querySelectorAll(".pr-10")).toHaveLength(1);
  });

  it("deleted rows have no room for a menu", async () => {
    h.filterParam = "deleted";
    mount();
    await flush();
    expect(text()).toContain("Trip x");
    expect(host.querySelectorAll(".pr-10")).toHaveLength(0);
  });

  it("deleted rows show Restore and the 30-day footer", async () => {
    h.filterParam = "deleted";
    mount();
    await flush();
    expect(text()).toContain("Trip x");
    expect(host.querySelectorAll('a[href^="/trips/"]')).toHaveLength(0);
    expect(chip("Restore")).toBeDefined();
    expect(text()).toContain("Deleted trips are removed after 30 days.");
    expect(host.querySelector('[aria-label="Trip actions"]')).toBeNull();
  });

  it("a card says how much of the trip was seen", async () => {
    h.progressOn = true;
    h.db.kept = [trip("t1", { days: [dayOf(["done", "open"])] })];
    mount();
    await flush();
    expect(text()).toContain("1 of 2 seen");
  });

  it("a card says nothing of it with the switch off", async () => {
    h.progressOn = false;
    h.db.kept = [trip("t1", { days: [dayOf(["done", "open"])] })];
    mount();
    await flush();
    expect(text()).not.toContain("seen");
  });
});
