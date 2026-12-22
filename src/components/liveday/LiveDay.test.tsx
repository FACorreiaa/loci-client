// @vitest-environment happy-dom
//
// The live day's panel, with the map left out: reordering by keyboard, ticks,
// the start falling back, read-only, the arrival offer, and location staying
// unasked until a tap.

import { TripPace } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { LocationProvider } from "~/contexts/LocationContext";
import type { Trip, TripStop } from "@/lib/api/trips";
import type { Fix } from "@/lib/liveday/arrival";
import type { LocationState } from "@/lib/liveday/origin";
import { saveStartPrefs } from "@/lib/liveday/origin";
import type { DayPlace } from "@/lib/liveday/day-places";
import { withStopMark } from "@/lib/trips/live-day-host";
import { clearEditHighlights, setEditHighlights } from "@/lib/trips/edit-highlights";
import LiveDay from "./LiveDay";
import type { LiveDayAccess, LiveDayApi, LiveDayProps, LiveLocation } from "./types";

// The server's switch for the chips; on unless a test turns it off.
const fixSwitch = vi.hoisted(() => ({ on: true }));
vi.mock("~/lib/api/entitlements", () => ({
  useFixMyDay: () => () => fixSwitch.on,
  noteFixMyDayOff: () => false,
}));

const captured = vi.hoisted(() => ({ calls: [] as [string, Record<string, unknown>][] }));
vi.mock("~/lib/analytics", async (orig) => ({
  ...(await orig<typeof import("~/lib/analytics")>()),
  capture: (name: string, props: Record<string, unknown>) => {
    captured.calls.push([name, props]);
  },
}));

// mapbox-gl needs WebGL; the panel does not need the map. What the screen
// hands it is kept, so a test can play the map's part (a held finger).
const mapProps = vi.hoisted(() => ({
  current: undefined as
    | {
        onMapHold?: (at: { latitude: number; longitude: number }) => void;
        onSelect?: (poi: { id: string; name: string; latitude: number; longitude: number }) => void;
        pointsOfInterest?: { id: string; name: string; color?: string }[];
      }
    | undefined,
}));
vi.mock("~/components/features/Map/Map", () => ({
  default: (p: typeof mapProps.current) => {
    mapProps.current = p;
    return null;
  },
}));
// The real thing, except that a test can take the search panel's file away.
const chunks = vi.hoisted(() => ({ noPicker: false }));
vi.mock("~/components/LazyPart", async (orig) => {
  const actual = await orig<typeof import("~/components/LazyPart")>();
  return {
    ...actual,
    default: (p: Parameters<typeof actual.default>[0]) => (
      <actual.default
        {...p}
        load={() =>
          chunks.noPicker && String(p.load).includes("PlacePicker")
            ? Promise.reject(new TypeError("Failed to fetch dynamically imported module: /x.js"))
            : p.load()
        }
      />
    ),
  };
});
// The page's search panel, cut down to its two ways out.
vi.mock("~/components/trip/PlacePicker", () => ({
  default: (p: {
    label: string;
    onSelect: (poi: Record<string, unknown>) => void;
    onAddUnknown?: (name: string) => void;
  }) => (
    <div data-testid="picker" data-label={p.label}>
      <button
        type="button"
        onClick={() =>
          p.onSelect({ id: "poi-9", name: "Park Güell", latitude: 41.4145, longitude: 2.1527 })
        }
      >
        Choose
      </button>
      <button type="button" onClick={() => p.onAddUnknown?.("Tapas with Marta")}>
        By name
      </button>
    </div>
  ),
}));

const stop = (
  id: string,
  name: string,
  lat: number,
  lon: number,
  orderIndex: number,
): TripStop => ({
  id,
  poiId: `poi-${id}`,
  orderIndex,
  name,
  notes: "",
  latitude: lat,
  longitude: lon,
});

const SAGRADA = { latitude: 41.4036, longitude: 2.1744 };

const makeTrip = (): Trip => ({
  id: "t1",
  userId: "u1",
  cityName: "Barcelona",
  title: "Barcelona",
  constraints: { pace: TripPace.MODERATE, interests: [] },
  version: 1n,
  createdAt: "",
  updatedAt: "",
  flights: [],
  stays: [{ cityName: "Barcelona", name: "Hotel Eixample", latitude: 41.3916, longitude: 2.1652 }],
  days: [
    {
      id: "d1",
      dayNumber: 1,
      stops: [
        stop("a", "Sagrada Família", SAGRADA.latitude, SAGRADA.longitude, 0),
        stop("b", "Casa Milà", 41.3953, 2.1619, 1),
        stop("c", "La Boqueria", 41.3817, 2.1716, 2),
      ],
    },
    { id: "d2", dayNumber: 2, stops: [] },
  ],
});

const makeApi = () => {
  const api = {
    reorderStops: vi.fn(async (input: { orderedStopIds: string[] }) => {
      const trip = makeTrip();
      const byId = new Map(trip.days[0].stops.map((s) => [s.id, s]));
      trip.days[0].stops = input.orderedStopIds.map((id, i) => ({
        ...byId.get(id)!,
        orderIndex: i,
      }));
      return { ...trip, version: 2n };
    }),
    moveStop: vi.fn(async () => makeTrip()),
    fetchTrip: vi.fn(async () => makeTrip()),
    markStop: vi.fn(async () => undefined),
    removeStop: vi.fn(async (input: { stopId: string; baseVersion: bigint }) => {
      const trip = makeTrip();
      trip.days[0].stops = trip.days[0].stops.filter((s) => s.id !== input.stopId);
      return { ...trip, version: input.baseVersion + 1n };
    }),
    addStop: vi.fn(async (input: { stop: { name: string } }) => {
      const trip = makeTrip();
      trip.days[0].stops.push(stop("n1", input.stop.name, 41.4145, 2.1527, 3));
      return { ...trip, version: 3n };
    }),
    setStopLocked: vi.fn(
      async (input: { stopId: string; locked: boolean; baseVersion: bigint }) => {
        const trip = makeTrip();
        trip.days[0].stops = trip.days[0].stops.map((s) =>
          s.id === input.stopId ? { ...s, locked: input.locked } : s,
        );
        return { ...trip, version: input.baseVersion + 1n };
      },
    ),
    suggestStopOrder: vi.fn(async (_request: { points: { id: string }[] }) => ({
      orderedIds: ["c", "a", "b"],
      beforeMeters: 3400,
      afterMeters: 2000,
    })),
    isConflict: (err: unknown) => err instanceof Error && err.message === "conflict",
  };
  return api satisfies LiveDayApi;
};

const makeLocation = (initial: LocationState = { status: "unavailable" }) => {
  const [state, setState] = createSignal<LocationState>(initial);
  const [fix, setFix] = createSignal<Fix | null>(null);
  const watch = vi.fn((_opts?: { prompt?: boolean }) => () => {});
  const location: LiveLocation = { state, fix, watch };
  return {
    location,
    watch,
    /** A new fix from the device. */
    at: (latitude: number, longitude: number, accuracy = 8) => {
      setFix({ latitude, longitude, accuracy });
      setState({ status: "granted", position: { latitude, longitude } });
      flush();
    },
  };
};

let host: HTMLDivElement;
let dispose: (() => void) | undefined;
let api: ReturnType<typeof makeApi>;

const mount = (
  opts: {
    access?: LiveDayAccess;
    location?: LiveLocation;
    trip?: Trip;
    /** A value, or an accessor to take the connection away and give it back. */
    online?: boolean | (() => boolean);
    orderTools?: boolean;
    loadPlaces?: () => Promise<DayPlace[]>;
    fixDay?: LiveDayApi["fixDay"];
    fixPreset?: LiveDayProps["fixPreset"];
    leftovers?: LiveDayProps["leftovers"];
    onOverview?: () => void;
  } = {},
) => {
  const [trip, setTrip] = createSignal(opts.trip ?? makeTrip());
  if (opts.fixDay) (api as LiveDayApi).fixDay = opts.fixDay;
  dispose = render(
    () => (
      <QueryClientProvider client={new QueryClient()}>
        <LiveDay
          trip={trip()}
          dayId="d1"
          onDayChange={() => {}}
          access={opts.access ?? "owner"}
          api={api}
          onTrip={setTrip}
          onMarkSaved={(stopId, status) =>
            setTrip((t) => ({
              ...t,
              days: t.days.map((d) => ({
                ...d,
                stops: d.stops.map((s) => (s.id === stopId ? { ...s, mark: status } : s)),
              })),
            }))
          }
          online={typeof opts.online === "function" ? opts.online() : (opts.online ?? true)}
          orderTools={opts.orderTools}
          loadPlaces={opts.loadPlaces}
          location={opts.location ?? makeLocation().location}
          // No street answers in tests: every leg is an estimate.
          fetchLegs={() => Promise.reject(new Error("no network in tests"))}
          fixPreset={opts.fixPreset}
          leftovers={opts.leftovers}
          onOverview={opts.onOverview}
        />
      </QueryClientProvider>
    ),
    host,
  );
  flush();
};

const names = () =>
  [...host.querySelectorAll("[data-stop-row]")].map((r) => r.getAttribute("data-id"));
const row = (id: string) => host.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
const click = (el: Element | null | undefined) => {
  (el as HTMLElement).click();
  flush();
};
/** Opens (or shuts) the one line the done and skipped stops fold into. */
const fold = () => host.querySelector<HTMLElement>(".ld-fold");
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

/** Selects a row and presses Remove twice: once to ask, once to confirm. */
const removeRow = (id: string) => {
  click(row(id).querySelector(".ld-name"));
  const remove = () =>
    [...row(id).querySelectorAll("button")].find((b) => b.textContent?.includes("Remove"));
  click(remove());
  click(remove());
};

/** A session whose token says who it is. */
const signInAs = (userId: string) =>
  localStorage.setItem("access_token", `x.${btoa(JSON.stringify({ user_id: userId }))}.y`);

/** Opens "Add stop" and waits for the panel, which is fetched on demand. */
const openPicker = async () => {
  click(button("Add stop"));
  await vi.waitFor(() => {
    flush();
    expect(host.querySelector('[data-testid="picker"]')).not.toBeNull();
  });
};

beforeEach(() => {
  localStorage.clear();
  api = makeApi();
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  mapProps.current = undefined;
  host.remove();
  vi.useRealTimers();
});

describe("LiveDay", () => {
  it("a changed stop carries the mark and loses it on clearEditHighlights", () => {
    mount();
    setEditHighlights("t1", { added: [], changed: ["b"], version: 5n });
    flush();
    expect(row("b").dataset.editHighlight).toBe("changed");
    clearEditHighlights("t1");
    flush();
    expect(row("b").dataset.editHighlight).toBeUndefined();
  });

  it("lists the day's stops with the letters their pins carry", () => {
    mount();
    expect(names()).toEqual(["a", "b", "c"]);
    expect(
      [...host.querySelectorAll("[data-stop-row] .ld-badge")].map((b) => b.textContent),
    ).toEqual(["A", "B", "C"]);
  });

  it("moves a stop with the arrow keys, keeps focus on it, and saves once", async () => {
    vi.useFakeTimers();
    mount();
    const grip = row("a").querySelector<HTMLElement>('[data-act="grip"]')!;
    grip.focus();
    grip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    flush();
    expect(names()).toEqual(["b", "a", "c"]);
    expect(document.activeElement).toBe(row("a").querySelector('[data-act="grip"]'));
    expect(host.querySelector("[aria-live]")?.textContent).toContain(
      "Sagrada Família moved to stop 2 of 3",
    );

    row("a")
      .querySelector<HTMLElement>('[data-act="grip"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    flush();
    expect(names()).toEqual(["b", "c", "a"]);
    expect(api.reorderStops).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(700);
    expect(api.reorderStops).toHaveBeenCalledTimes(1);
    expect(api.reorderStops.mock.calls[0][0]).toMatchObject({
      dayId: "d1",
      orderedStopIds: ["b", "c", "a"],
      baseVersion: 1n,
    });
    flush();
    expect(names()).toEqual(["b", "c", "a"]);
  });

  it("offers Up and Down buttons on the selected row", () => {
    mount();
    click(row("b").querySelector(".ld-name"));
    click(row("b").querySelector('[data-act="up"]'));
    expect(names()).toEqual(["b", "a", "c"]);
    expect(row("b").querySelector<HTMLButtonElement>('[data-act="up"]')?.disabled).toBe(true);
  });

  it("moves a stop to another day without a drag, says so, and keeps the focus in the list", async () => {
    vi.useFakeTimers();
    mount();
    click(row("a").querySelector(".ld-name"));
    const toDay2 = row("a").querySelector<HTMLElement>('[data-act="to-day"]')!;
    expect(toDay2.getAttribute("aria-label")).toBe("Move Sagrada Família to day 2");
    toDay2.focus();
    click(toDay2);
    expect(names()).toEqual(["b", "c"]);
    expect(document.activeElement).toBe(row("b").querySelector(".ld-name"));
    expect(host.querySelector("[aria-live]")?.textContent).toContain(
      "Sagrada Família moved to day 2",
    );
    await vi.advanceTimersByTimeAsync(700);
    expect(api.moveStop).toHaveBeenCalledTimes(1);
    expect(api.moveStop).toHaveBeenCalledWith(
      expect.objectContaining({ stopId: "a", toDayId: "d2", toIndex: 0, baseVersion: 1n }),
    );
  });

  it("puts the focus on the day's tab when its last stop is moved away", () => {
    const trip = makeTrip();
    trip.days[0].stops = trip.days[0].stops.slice(0, 1);
    mount({ trip });
    click(row("a").querySelector(".ld-name"));
    click(row("a").querySelector('[data-act="to-day"]'));
    expect(names()).toEqual([]);
    expect(document.activeElement).toBe(host.querySelector('[data-day-id="d1"]'));
  });

  it("asks which day on a longer trip, and offers none on a trip of one day", () => {
    const trip = makeTrip();
    trip.days.push({ id: "d3", dayNumber: 3, stops: [] });
    mount({ trip });
    click(row("a").querySelector(".ld-name"));
    const which = row("a").querySelector<HTMLElement>('[data-act="other-day"]')!;
    expect(which.getAttribute("aria-expanded")).toBe("false");
    expect(row("a").querySelector('[data-act="to-day"]')).toBeNull();
    click(which);
    expect(which.getAttribute("aria-expanded")).toBe("true");
    expect([...row("a").querySelectorAll('[data-act="to-day"]')].map((b) => b.textContent)).toEqual(
      ["To Day 2", "To Day 3"],
    );
    dispose?.();

    const short = makeTrip();
    short.days = short.days.slice(0, 1);
    mount({ trip: short });
    click(row("a").querySelector(".ld-name"));
    expect(row("a").querySelector('[data-act="to-day"], [data-act="other-day"]')).toBeNull();
  });

  it("leaves a stop the server has not added yet where it is", async () => {
    api.addStop.mockReturnValue(new Promise(() => {}) as never);
    mount();
    await openPicker();
    click(button("Choose"));
    const added = names().find((id) => !["a", "b", "c"].includes(id!))!;
    expect(added).toBeTruthy();
    click(row(added).querySelector(".ld-name"));
    click(row(added).querySelector('[data-act="to-day"]'));
    // The server does not know its id yet: nothing it could be asked to move.
    expect(names()).toContain(added);
    expect(api.moveStop).not.toHaveBeenCalled();
  });

  it("holds a stop in its day while offline", () => {
    mount({ online: false });
    click(row("a").querySelector(".ld-name"));
    expect(row("a").querySelector<HTMLButtonElement>('[data-act="to-day"]')?.disabled).toBe(true);
  });

  it("ticks a stop at once and sends it", () => {
    mount();
    click(row("a").querySelector(".ld-tick"));
    // It leaves the list for the folded line above the start.
    expect(names()).toEqual(["b", "c"]);
    expect(fold()?.textContent).toContain("1 done");
    click(fold());
    expect(row("a").getAttribute("data-status")).toBe("done");
    expect(api.markStop).toHaveBeenCalledWith({
      tripId: "t1",
      dayId: "d1",
      stopId: "a",
      status: "done",
      markedAt: expect.any(Number),
    });
    // What comes next moves on to the next open stop.
    expect(host.querySelector("header")?.textContent).toContain("Casa Milà");
  });

  it("sends a kept tick again by itself while the screen is open", async () => {
    vi.useFakeTimers();
    api.markStop.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    api.markStop.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mount();
    click(row("a").querySelector(".ld-tick"));
    await vi.advanceTimersByTimeAsync(0);
    flush();
    expect(host.textContent).toContain("1 tick kept on this device");
    // The browser never said it was offline, so no "online" will come.
    await vi.advanceTimersByTimeAsync(60_000);
    flush();
    expect(api.markStop).toHaveBeenCalledTimes(3);
    expect(host.textContent).not.toContain("kept on this device");
    expect(names()).toEqual(["b", "c"]);
  });

  it("keeps the ticks of two open tabs, whichever wrote last", async () => {
    signInAs("ana");
    api.markStop.mockRejectedValue(new TypeError("Failed to fetch"));
    const waitsHere = () =>
      vi.waitFor(() => {
        flush();
        expect(host.textContent).toContain("kept on this device");
      });
    // Both tabs are open before either ticks anything.
    const here = host;
    mount();
    const closeFirst = dispose;
    host = document.createElement("div");
    document.body.appendChild(host);
    mount();
    const there = host;
    const closeSecond = dispose;

    host = here;
    click(row("a").querySelector(".ld-tick"));
    await waitsHere();
    host = there;
    click(row("b").querySelector(".ld-tick"));
    await waitsHere();
    closeFirst?.();
    closeSecond?.();
    there.remove();

    host = here;
    mount();
    expect(names()).toEqual(["c"]);
  });

  it("does not show or send a tick another account left on this device", async () => {
    signInAs("ana");
    api.markStop.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mount();
    click(row("a").querySelector(".ld-tick"));
    await vi.waitFor(() => {
      flush();
      expect(host.textContent).toContain("1 tick kept on this device");
    });
    dispose?.();

    signInAs("rui");
    mount();
    expect(names()).toEqual(["a", "b", "c"]);
    expect(api.markStop).toHaveBeenCalledTimes(1);
    dispose?.();

    signInAs("ana");
    mount();
    expect(names()).toEqual(["b", "c"]);
    await vi.waitFor(() => expect(api.markStop).toHaveBeenCalledTimes(2));
  });

  it("keeps a tick shown after the server has taken it", async () => {
    mount();
    click(row("a").querySelector(".ld-tick"));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(names()).toEqual(["b", "c"]);
    expect(fold()?.textContent).toContain("1 done");
  });

  it("folds done and skipped stops into one line, opened on request and un-ticked from there", () => {
    const trip = makeTrip();
    trip.days[0].stops[0].mark = "done";
    trip.days[0].stops[1].mark = "skipped";
    mount({ trip });
    expect(names()).toEqual(["c"]);
    expect(fold()?.textContent).toContain("1 done, 1 skipped");
    expect(fold()?.getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector('[data-id="a"]')).toBeNull();

    click(fold());
    // Dimmed rows that keep the letter of their place in the day, with no handle.
    expect(row("a").hasAttribute("data-folded")).toBe(true);
    expect(row("a").querySelector(".ld-badge")?.textContent).toBe("A");
    expect(row("a").querySelector(".ld-handle")).toBeNull();
    expect(row("c").querySelector(".ld-badge")?.textContent).toBe("C");

    click(row("a").querySelector(".ld-tick"));
    expect(api.markStop).toHaveBeenLastCalledWith(
      expect.objectContaining({ stopId: "a", status: "open" }),
    );
    expect(names()).toEqual(["a", "c"]);
    expect(fold()?.textContent).toContain("1 skipped");
  });

  it("saves the whole day's order when an open stop moves past a folded one", async () => {
    vi.useFakeTimers();
    const trip = makeTrip();
    trip.days[0].stops[1].mark = "done";
    mount({ trip });
    expect(names()).toEqual(["a", "c"]);
    row("a")
      .querySelector<HTMLElement>('[data-act="grip"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    flush();
    expect(names()).toEqual(["c", "a"]);
    expect(host.querySelector("[aria-live]")?.textContent).toContain("moved to stop 2 of 2 left");
    await vi.advanceTimersByTimeAsync(700);
    // The done stop (b) stays before the open stop it preceded.
    expect(api.reorderStops.mock.calls[0][0]).toMatchObject({ orderedStopIds: ["b", "c", "a"] });
  });

  it("shows every stop, unfolded, once the day is done", () => {
    const trip = makeTrip();
    for (const s of trip.days[0].stops) s.mark = "done";
    trip.days[0].stops[2].mark = "skipped";
    mount({ trip });
    expect(fold()).toBeNull();
    expect(host.querySelector("header")?.textContent).toContain("Day done");
    expect(
      [...host.querySelectorAll("[data-folded]")].map((r) => r.getAttribute("data-id")),
    ).toEqual(["a", "b", "c"]);
    expect(host.querySelectorAll(".ld-handle").length).toBe(0);
    // Still un-tickable.
    click(row("a").querySelector(".ld-tick"));
    expect(names()).toEqual(["a"]);
  });

  it("hides the travel modes and counts the stops once the day is done", () => {
    const trip = makeTrip();
    for (const s of trip.days[0].stops) s.mark = "done";
    mount({ trip });
    expect(host.querySelector("header")?.textContent).toContain("All 3 stops done");
    expect(host.querySelector(".ld-modes")).toBeNull();
    dispose?.();
    dispose = undefined;
    host.innerHTML = "";
    trip.days[0].stops[2].mark = "skipped";
    mount({ trip });
    expect(host.querySelector("header")?.textContent).toContain("2 of 3 done, 1 skipped");
  });

  it("adds a found place to the open day: on the list at once, then saved", async () => {
    mount();
    await openPicker();
    expect(host.querySelector('[data-testid="picker"]')?.getAttribute("data-label")).toBe(
      "Add to Day 1",
    );
    vi.useFakeTimers();
    click(button("Choose"));
    // On screen before any call, and the panel is shut.
    expect(names()).toEqual(["a", "b", "c", "new:1"]);
    expect(row("new:1").textContent).toContain("Park Güell");
    expect(host.querySelector('[data-testid="picker"]')).toBeNull();
    expect(api.addStop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(700);
    expect(api.addStop.mock.calls[0][0]).toEqual({
      tripId: "t1",
      dayId: "d1",
      baseVersion: 1n,
      stop: {
        name: "Park Güell",
        poiId: "poi-9",
        latitude: 41.4145,
        longitude: 2.1527,
        address: undefined,
      },
    });
    flush();
    expect(names()).toEqual(["a", "b", "c", "n1"]);
  });

  it("adds a place Lugarly does not know by its name", async () => {
    mount();
    await openPicker();
    vi.useFakeTimers();
    click(button("By name"));
    await vi.advanceTimersByTimeAsync(700);
    expect(api.addStop.mock.calls[0][0]).toMatchObject({ stop: { name: "Tapas with Marta" } });
  });

  it("sends an add made while a reorder is unsaved after it, on the version it saved", async () => {
    mount();
    await openPicker();
    vi.useFakeTimers();
    row("a")
      .querySelector<HTMLElement>('[data-act="grip"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    flush();
    click(button("Choose"));
    expect(names()).toEqual(["b", "a", "c", "new:1"]);
    await vi.advanceTimersByTimeAsync(700);
    expect(api.reorderStops).toHaveBeenCalledTimes(1);
    expect(api.reorderStops.mock.calls[0][0]).toMatchObject({
      orderedStopIds: ["b", "a", "c"],
      baseVersion: 1n,
    });
    await vi.advanceTimersByTimeAsync(700);
    expect(api.addStop).toHaveBeenCalledTimes(1);
    // The reorder answered with version 2; the add goes out against that.
    expect(api.addStop.mock.calls[0][0]).toMatchObject({ baseVersion: 2n });
  });

  it("re-reads the trip and adds again when the add conflicts", async () => {
    api.addStop.mockRejectedValueOnce(new Error("conflict"));
    api.fetchTrip.mockResolvedValueOnce({ ...makeTrip(), version: 2n });
    mount();
    await openPicker();
    vi.useFakeTimers();
    click(button("Choose"));
    await vi.advanceTimersByTimeAsync(700);
    expect(api.fetchTrip).toHaveBeenCalledTimes(1);
    expect(api.addStop).toHaveBeenCalledTimes(2);
    expect(api.addStop.mock.calls[1][0]).toMatchObject({ baseVersion: 2n });
    flush();
    expect(names()).toEqual(["a", "b", "c", "n1"]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps the day when the search panel cannot be loaded, and tries again", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    chunks.noPicker = true;
    mount();
    click(button("Add stop"));
    await vi.waitFor(() => {
      flush();
      expect(host.textContent).toContain("Couldn't load the search.");
    });
    expect(names()).toEqual(["a", "b", "c"]);
    chunks.noPicker = false;
    online.mockRestore();
    click(button("Try again"));
    await vi.waitFor(() => {
      flush();
      expect(host.querySelector('[data-testid="picker"]')).not.toBeNull();
    });
  });

  it("takes a stop that could not be added off the list and says so", async () => {
    api.addStop.mockRejectedValueOnce(new Error("down"));
    mount();
    await openPicker();
    vi.useFakeTimers();
    click(button("Choose"));
    await vi.advanceTimersByTimeAsync(700);
    flush();
    expect(names()).toEqual(["a", "b", "c"]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "We couldn't add that stop",
    );
  });

  it("takes a removed stop off the list at once and removes it after the wait", async () => {
    vi.useFakeTimers();
    mount();
    removeRow("b");
    expect(names()).toEqual(["a", "c"]);
    expect(api.removeStop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(700);
    expect(api.removeStop).toHaveBeenCalledTimes(1);
    expect(api.removeStop.mock.calls[0][0]).toMatchObject({ stopId: "b", baseVersion: 1n });
    flush();
    expect(names()).toEqual(["a", "c"]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("re-reads the trip and removes again when its version was stale", async () => {
    vi.useFakeTimers();
    api.removeStop.mockRejectedValueOnce(new Error("conflict"));
    api.fetchTrip.mockResolvedValueOnce({ ...makeTrip(), version: 7n });
    mount();
    removeRow("b");
    await vi.advanceTimersByTimeAsync(700);
    expect(api.fetchTrip).toHaveBeenCalledTimes(1);
    expect(api.removeStop).toHaveBeenCalledTimes(2);
    expect(api.removeStop.mock.calls[1][0]).toMatchObject({ stopId: "b", baseVersion: 7n });
    flush();
    expect(names()).toEqual(["a", "c"]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps the second of two quick removes", async () => {
    vi.useFakeTimers();
    mount();
    removeRow("a");
    removeRow("b");
    expect(names()).toEqual(["c"]);
    await vi.advanceTimersByTimeAsync(700);
    expect(api.removeStop).toHaveBeenCalledTimes(2);
    expect(api.removeStop.mock.calls[0][0]).toMatchObject({ stopId: "a", baseVersion: 1n });
    // The first removal answered with version 2; the second goes out against that.
    expect(api.removeStop.mock.calls[1][0]).toMatchObject({ stopId: "b", baseVersion: 2n });
  });

  it("puts a stop that could not be removed back and says so", async () => {
    vi.useFakeTimers();
    api.removeStop.mockRejectedValueOnce(new Error("down"));
    mount();
    removeRow("b");
    await vi.advanceTimersByTimeAsync(700);
    flush();
    expect(names()).toEqual(["a", "b", "c"]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "We couldn't remove that stop",
    );
  });

  it("holds Add stop still while offline", () => {
    mount({ online: false });
    expect(button("Add stop")?.disabled).toBe(true);
  });

  it("keeps the keyboard's focus in the list when a ticked row folds away", () => {
    mount();
    const tick = row("a").querySelector<HTMLElement>(".ld-tick")!;
    tick.focus();
    click(tick);
    expect(document.activeElement).toBe(row("b").querySelector(".ld-tick"));
  });

  it("starts the timeline with where the route begins, joined to the next stop", async () => {
    mount({ location: makeLocation({ status: "denied" }).location });
    const start = host.querySelector(".ld-start");
    expect(start?.textContent).toContain("Hotel Eixample");
    // The start row sits right above the first open stop, whose leg comes from it.
    expect(
      start?.parentElement?.nextElementSibling
        ?.querySelector("[data-stop-row]")
        ?.getAttribute("data-id"),
    ).toBe("a");
    expect(row("a").querySelector(".ld-leg")?.textContent).toContain("Finding the way");
    // The street answer never comes in tests: the estimate stands in for it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
    expect(row("a").querySelector(".ld-leg")?.textContent).toMatch(/~\d+ min/);
  });

  it("skips a stop from its row, and brings it back", () => {
    mount();
    click(row("b").querySelector(".ld-name"));
    click(button("Skip"));
    expect(names()).toEqual(["a", "c"]);
    expect(fold()?.textContent).toContain("1 skipped");
    expect(api.markStop).toHaveBeenLastCalledWith(expect.objectContaining({ status: "skipped" }));
    click(fold());
    expect(row("b").getAttribute("data-status")).toBe("skipped");
    // Still selected, so its actions are open under it.
    click(button("Bring back"));
    expect(names()).toEqual(["a", "b", "c"]);
    expect(row("b").getAttribute("data-status")).toBe("open");
  });

  it("says why when the picked start could not be used", () => {
    saveStartPrefs("t1", "d1", { choice: { kind: "my_location" } });
    mount({ location: makeLocation({ status: "denied" }).location });
    const note = host.querySelector('[role="status"][data-tone="warn"]');
    expect(note?.textContent).toContain(
      "Location is off for this site, so the route starts at Hotel Eixample.",
    );
  });

  it("starts at the hotel without a word when no start was picked", () => {
    mount({ location: makeLocation({ status: "denied" }).location });
    expect(host.textContent).toContain("Hotel Eixample");
    expect(host.textContent).not.toContain("Location is off");
  });

  it("is read only for someone who is not the owner", () => {
    mount({ access: "read_only" });
    expect(names()).toEqual(["a", "b", "c"]);
    expect(host.querySelectorAll(".ld-handle, .ld-tick").length).toBe(0);
    expect(host.textContent).toContain("Only the trip's owner can tick stops off");
    click(row("a").querySelector(".ld-name"));
    expect(button("Skip")).toBeUndefined();
    expect(button("Add stop")).toBeUndefined();
  });

  it("asks a signed-out visitor to sign in, and changes nothing", () => {
    mount({ access: "signed_out" });
    expect(host.querySelector('a[href="/auth/signin"]')).not.toBeNull();
    expect(host.querySelectorAll(".ld-handle, .ld-tick").length).toBe(0);
  });

  it("keeps ticks working offline and holds the order still", () => {
    mount({ online: false });
    expect(host.textContent).toContain("You're offline");
    expect(row("a").querySelector<HTMLButtonElement>(".ld-handle")?.disabled).toBe(true);
    click(row("a").querySelector(".ld-tick"));
    expect(names()).toEqual(["b", "c"]);
    expect(fold()?.textContent).toContain("1 done");
  });

  it("offers arrival after two accurate fixes at a stop, and only offers", () => {
    const device = makeLocation();
    mount({ location: device.location });
    device.at(SAGRADA.latitude + 0.0001, SAGRADA.longitude);
    expect(host.textContent).not.toContain("You're at");
    device.at(SAGRADA.latitude + 0.00012, SAGRADA.longitude);
    expect(host.textContent).toContain("You're at Sagrada Família. Done?");
    // Nothing was marked by arriving.
    expect(api.markStop).not.toHaveBeenCalled();
    expect(row("a").getAttribute("data-status")).toBe("open");

    click(button("Done"));
    expect(api.markStop).toHaveBeenCalledWith(
      expect.objectContaining({ stopId: "a", status: "done" }),
    );
    expect(host.textContent).not.toContain("You're at");
  });

  it("keeps the arrival offer away for that stop after Not yet", () => {
    const device = makeLocation();
    mount({ location: device.location });
    device.at(SAGRADA.latitude, SAGRADA.longitude);
    device.at(SAGRADA.latitude + 0.00005, SAGRADA.longitude);
    click(button("Not yet"));
    expect(host.textContent).not.toContain("You're at");
    device.at(SAGRADA.latitude, SAGRADA.longitude);
    device.at(SAGRADA.latitude + 0.00005, SAGRADA.longitude);
    expect(host.textContent).not.toContain("You're at");
    expect(api.markStop).not.toHaveBeenCalled();
  });

  it("makes no arrival offer to someone who cannot tick", () => {
    const device = makeLocation();
    mount({ access: "read_only", location: device.location });
    device.at(SAGRADA.latitude, SAGRADA.longitude);
    device.at(SAGRADA.latitude + 0.00005, SAGRADA.longitude);
    expect(host.textContent).not.toContain("You're at");
  });

  it("holds a watch on load without asking, and asks only when My location is tapped", () => {
    const device = makeLocation();
    mount({ location: device.location });
    expect(device.watch).toHaveBeenCalledTimes(1);
    expect(device.watch.mock.calls[0][0]?.prompt).not.toBe(true);

    click(host.querySelector('[aria-controls="ld-start-picker"]'));
    click(button("My location"));
    expect(device.watch).toHaveBeenLastCalledWith({ prompt: true });
  });

  it("never asks the browser for a position on load", async () => {
    const geo = { getCurrentPosition: vi.fn(), watchPosition: vi.fn(() => 1), clearWatch: vi.fn() };
    Object.defineProperty(navigator, "geolocation", { value: geo, configurable: true });
    Object.defineProperty(navigator, "permissions", {
      value: { query: () => Promise.resolve({ state: "prompt", onchange: null }) },
      configurable: true,
    });
    dispose = render(
      () => (
        <LocationProvider>
          <LiveDay
            trip={makeTrip()}
            dayId="d1"
            onDayChange={() => {}}
            access="owner"
            api={api}
            onTrip={() => {}}
            onMarkSaved={() => {}}
            online
            fetchLegs={() => Promise.reject(new Error("no network in tests"))}
          />
        </LocationProvider>
      ),
      host,
    );
    flush();
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(names()).toEqual(["a", "b", "c"]);
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    expect(geo.watchPosition).not.toHaveBeenCalled();
  });

  it("draws a skeleton while the trip is on its way", () => {
    dispose = render(
      () => (
        <LiveDay
          loading
          dayId="d1"
          onDayChange={() => {}}
          access="owner"
          api={api}
          onTrip={() => {}}
          onMarkSaved={() => {}}
        />
      ),
      host,
    );
    flush();
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(names()).toEqual([]);
  });
});

/** A row's lock button, when its extras are open. */
const lockButton = (id: string) =>
  [...row(id).querySelectorAll("button")].find((b) => b.textContent?.includes("its place"));
/** Plays the map's part: a finger held still on it. */
const hold = async (at = { latitude: 41.387, longitude: 2.17 }) => {
  await vi.waitFor(() => expect(mapProps.current?.onMapHold).toBeDefined());
  mapProps.current!.onMapHold!(at);
  flush();
};
const heldName = () =>
  host.querySelector<HTMLInputElement>('[data-testid="ld-held-name"]') ?? undefined;

describe("LiveDay: lock, Best order, a held point", () => {
  it("offers no lock and no Best order on a server without them", () => {
    mount();
    click(row("b").querySelector(".ld-name"));
    expect(lockButton("b")).toBeUndefined();
    expect(host.querySelector('[data-testid="ld-best-order"]')).toBeNull();
  });

  it("locks a stop from its row: marked at once, saved after the wait", async () => {
    mount({ orderTools: true });
    vi.useFakeTimers();
    click(row("b").querySelector(".ld-name"));
    click(lockButton("b"));
    expect(row("b").querySelector(".ld-lock")).not.toBeNull();
    expect(row("b").textContent).toContain("locked in place");
    expect(lockButton("b")?.textContent).toContain("Unlock its place");
    await vi.advanceTimersByTimeAsync(700);
    expect(api.setStopLocked.mock.calls[0][0]).toEqual({
      tripId: "t1",
      stopId: "b",
      locked: true,
      baseVersion: 1n,
    });
    flush();
    expect(row("b").querySelector(".ld-lock")).not.toBeNull();
  });

  it("shows Best order's saving before anything moves, then takes it on request", async () => {
    mount({ orderTools: true });
    click(host.querySelector('[data-testid="ld-best-order"]'));
    await vi.waitFor(() => {
      flush();
      expect(host.querySelector('[data-testid="ld-best-order-card"]')).not.toBeNull();
    });
    const card = host.querySelector('[data-testid="ld-best-order-card"]')!;
    expect(card.textContent).toContain("About 1.4 km shorter");
    expect(card.textContent).toContain("La Boqueria → Sagrada Família → Casa Milà");
    expect(names()).toEqual(["a", "b", "c"]);
    // The button gives way to the card.
    expect(host.querySelector('[data-testid="ld-best-order"]')).toBeNull();

    vi.useFakeTimers();
    click(host.querySelector('[data-testid="ld-best-order-use"]'));
    expect(names()).toEqual(["c", "a", "b"]);
    expect(host.querySelector('[data-testid="ld-best-order-card"]')).toBeNull();
    await vi.advanceTimersByTimeAsync(700);
    expect(api.reorderStops.mock.calls[0][0]).toMatchObject({ orderedStopIds: ["c", "a", "b"] });
  });

  it("keeps the order on Keep mine", async () => {
    mount({ orderTools: true });
    click(host.querySelector('[data-testid="ld-best-order"]'));
    await vi.waitFor(() => {
      flush();
      expect(host.querySelector('[data-testid="ld-best-order-keep"]')).not.toBeNull();
    });
    click(host.querySelector('[data-testid="ld-best-order-keep"]'));
    expect(host.querySelector('[data-testid="ld-best-order-card"]')).toBeNull();
    expect(names()).toEqual(["a", "b", "c"]);
    expect(api.reorderStops).not.toHaveBeenCalled();
  });

  it("asks for a name when the map is held, and adds the point at the end of the day", async () => {
    mount();
    await hold();
    expect(host.querySelector('[data-testid="ld-held-card"]')?.textContent).toContain(
      "Add this point to the day?",
    );
    const input = heldName()!;
    input.value = "Rooftop bar";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    vi.useFakeTimers();
    click(host.querySelector('[data-testid="ld-held-add"]'));
    expect(host.querySelector('[data-testid="ld-held-card"]')).toBeNull();
    expect(names()).toEqual(["a", "b", "c", "new:1"]);
    expect(row("new:1").textContent).toContain("Rooftop bar");
    await vi.advanceTimersByTimeAsync(700);
    expect(api.addStop.mock.calls[0][0]).toMatchObject({
      stop: { name: "Rooftop bar", latitude: 41.387, longitude: 2.17 },
    });
  });

  it("names a point left unnamed, and adds nothing on Cancel", async () => {
    mount();
    await hold();
    click(button("Cancel"));
    expect(host.querySelector('[data-testid="ld-held-card"]')).toBeNull();
    expect(names()).toEqual(["a", "b", "c"]);

    await hold();
    click(host.querySelector('[data-testid="ld-held-add"]'));
    expect(row("new:1").textContent).toContain("Pinned point");
  });

  it("asks nothing of someone who cannot add, or while offline", async () => {
    mount({ access: "read_only" });
    await hold();
    expect(host.querySelector('[data-testid="ld-held-card"]')).toBeNull();
    dispose?.();
    mount({ online: false });
    await hold();
    expect(host.querySelector('[data-testid="ld-held-card"]')).toBeNull();
  });
});

// Between Casa Milà and La Boqueria, a hotel up the hill, and one too far away.
const CAFE: DayPlace = {
  id: "r1",
  poiId: "r1",
  name: "Café Zurich",
  kind: "food",
  position: { latitude: 41.3885, longitude: 2.1667 },
};
const FUSTER: DayPlace = {
  id: "h1",
  name: "Hotel Casa Fuster",
  kind: "hotel",
  position: { latitude: 41.398, longitude: 2.157 },
};
const GIRONA: DayPlace = {
  id: "far",
  name: "Girona",
  kind: "sight",
  position: { latitude: 41.98, longitude: 2.82 },
};
const placePins = () =>
  (mapProps.current?.pointsOfInterest ?? []).filter((p) => p.id.startsWith("place:"));
const pickPlace = (place: DayPlace) => {
  mapProps.current!.onSelect!({ id: `place:${place.id}`, name: place.name, ...place.position });
  flush();
};
const placesToggle = () => host.querySelector<HTMLElement>('[data-testid="ld-places"]');
const showPlaces = async () => {
  await vi.waitFor(() => expect(mapProps.current).toBeDefined());
  click(placesToggle());
  await vi.waitFor(() => {
    flush();
    expect(placePins().length).toBeGreaterThan(0);
  });
};

describe("LiveDay: the search's other places on the map", () => {
  it("offers no toggle when the host has no places to give", () => {
    mount();
    expect(placesToggle()).toBeNull();
  });

  it("draws the places near the day once turned on, asking for them once", async () => {
    const loadPlaces = vi.fn(async () => [CAFE, FUSTER, GIRONA]);
    mount({ loadPlaces });
    expect(placesToggle()?.getAttribute("aria-pressed")).toBe("false");
    await showPlaces();
    expect(placePins().map((p) => p.name)).toEqual(["Café Zurich", "Hotel Casa Fuster"]);
    expect(placesToggle()?.getAttribute("aria-pressed")).toBe("true");
    click(placesToggle());
    expect(placePins()).toEqual([]);
    click(placesToggle());
    expect(placePins()).toHaveLength(2);
    expect(loadPlaces).toHaveBeenCalledTimes(1);
  });

  it("leaves out a place already on the day", async () => {
    mount({ loadPlaces: async () => [CAFE, { ...CAFE, id: "dup", name: "Casa Milà" }] });
    await showPlaces();
    expect(placePins().map((p) => p.name)).toEqual(["Café Zurich"]);
  });

  it("adds a picked place where it costs the walk least, and says so", async () => {
    mount({ loadPlaces: async () => [CAFE] });
    await showPlaces();
    pickPlace(CAFE);
    const card = host.querySelector('[data-testid="ld-place-card"]');
    expect(card?.textContent).toContain("Café Zurich");
    expect(card?.querySelector('[data-testid="ld-place-extra"]')?.textContent).toMatch(
      /^Adds ~\d+ min walk, after Casa Milà\.$/,
    );
    expect(card?.querySelector('[data-testid="ld-place-start"]')).toBeNull();
    vi.useFakeTimers();
    click(host.querySelector('[data-testid="ld-place-add"]'));
    expect(host.querySelector('[data-testid="ld-place-card"]')).toBeNull();
    expect(names()).toEqual(["a", "b", "new:1", "c"]);
    await vi.advanceTimersByTimeAsync(700);
    expect(api.addStop.mock.calls[0][0]).toMatchObject({
      afterStopId: "b",
      stop: { name: "Café Zurich", poiId: "r1", latitude: 41.3885, longitude: 2.1667 },
    });
  });

  it("makes a picked hotel where the day starts", async () => {
    mount({ loadPlaces: async () => [FUSTER] });
    await showPlaces();
    pickPlace(FUSTER);
    click(host.querySelector('[data-testid="ld-place-start"]'));
    expect(host.querySelector('[data-testid="ld-place-card"]')).toBeNull();
    expect(host.querySelector(".ld-start__name")?.textContent).toContain("Hotel Casa Fuster");
    // Drawn once, as the start.
    expect(placePins()).toEqual([]);
  });

  it("shows a read-only day the place, but no add", async () => {
    mount({ access: "read_only", loadPlaces: async () => [CAFE] });
    await showPlaces();
    pickPlace(CAFE);
    expect(host.querySelector('[data-testid="ld-place-card"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="ld-place-add"]')).toBeNull();
  });

  it("asks again after finding nothing, since the search may still be arriving", async () => {
    const loadPlaces = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([CAFE]);
    mount({ loadPlaces });
    await vi.waitFor(() => expect(mapProps.current).toBeDefined());
    click(placesToggle());
    await vi.waitFor(() => {
      flush();
      expect(host.querySelector('[aria-live="polite"]')?.textContent).toContain(
        "found no other places",
      );
    });
    click(placesToggle());
    await showPlaces();
    expect(placePins().map((p) => p.name)).toEqual(["Café Zurich"]);
    expect(loadPlaces).toHaveBeenCalledTimes(2);
  });

  it("never puts a place after a stop that is done", async () => {
    const trip = makeTrip();
    trip.days[0].stops[1] = { ...trip.days[0].stops[1], mark: "done" };
    mount({ trip, loadPlaces: async () => [CAFE] });
    await showPlaces();
    pickPlace(CAFE);
    const extra = host.querySelector('[data-testid="ld-place-extra"]')?.textContent ?? "";
    expect(extra).toMatch(/^Adds ~\d+ min walk, after /);
    expect(extra).not.toContain("Casa Milà");
  });

  it("turns itself off and says so when the places cannot be loaded", async () => {
    mount({ loadPlaces: () => Promise.reject(new Error("offline")) });
    await vi.waitFor(() => expect(mapProps.current).toBeDefined());
    click(placesToggle());
    await vi.waitFor(() => {
      flush();
      expect(placesToggle()?.getAttribute("aria-pressed")).toBe("false");
    });
    expect(host.querySelector('[aria-live="polite"]')?.textContent).toContain(
      "couldn't load the search's other places",
    );
  });
});

const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const todayTrip = (): Trip => {
  const trip = makeTrip();
  trip.days[0] = { ...trip.days[0], date: localDate(new Date()) };
  return trip;
};
const chips = () => host.querySelector('[data-testid="fix-chips"]');

describe("Fix my day on the live day", () => {
  const fixDay = vi.fn(async () => ({}) as never);

  it("shows the chips on today's day when the host can fix", () => {
    mount({ trip: todayTrip(), fixDay });
    expect(chips()).not.toBeNull();
  });

  it("no chips on another day, or when the host gives no fixDay", () => {
    mount({ fixDay });
    expect(chips()).toBeNull();
    dispose?.();
    host.replaceChildren();
    api = makeApi();
    mount({ trip: todayTrip() });
    expect(chips()).toBeNull();
  });

  it("no chips for a reader who is not the owner or a co-planner", () => {
    mount({ trip: { ...todayTrip(), viewerRole: "viewer" }, fixDay });
    expect(chips()).toBeNull();
  });

  it("with the switch off, nothing at all is drawn: no chips and no empty strip", () => {
    fixSwitch.on = false;
    try {
      mount({ trip: todayTrip(), fixDay });
      expect(chips()).toBeNull();
      // No bordered strip left behind between the header and the list.
      const header = host.querySelector("header");
      const next = header?.nextElementSibling;
      expect(next?.classList.contains("ld-scroll")).toBe(true);
    } finally {
      fixSwitch.on = true;
    }
  });
});

// ---- left to see ----

const mark = (id: string, order: number, m?: string, lat?: number, lon?: number) =>
  ({
    id,
    poiId: "",
    orderIndex: order,
    name: id.toUpperCase(),
    notes: "",
    mark: m,
    latitude: lat,
    longitude: lon,
  }) as unknown as TripStop;

/** Lisbon (days 1 and 3) and Porto (day 2), each with an open and a skipped stop. */
const twoCities = (): Trip => ({
  ...makeTrip(),
  title: "Portugal",
  cityName: "Lisbon",
  days: [
    {
      id: "d1",
      dayNumber: 1,
      stops: [
        mark("a", 0, undefined, 38.72, -9.14),
        mark("b", 1, "done", 38.73, -9.15),
        mark("c", 2, "skipped", 38.71, -9.13),
      ],
    },
    {
      id: "d2",
      dayNumber: 2,
      cityName: "Porto",
      stops: [mark("d", 0, undefined, 41.15, -8.61), mark("e", 1, "skipped")],
    },
    { id: "d3", dayNumber: 3, stops: [mark("f", 0, undefined, 38.7, -9.2)] },
  ],
});

const settle = async () => {
  await Promise.resolve();
  flush();
};

describe("LiveDay: left to see", () => {
  const onCity = vi.fn();
  beforeEach(() => onCity.mockClear());
  const open = async (over: Parameters<typeof mount>[0] = {}) => {
    mount({ trip: twoCities(), leftovers: { onCity }, ...over });
    await vi.waitFor(() => expect(names().length).toBeGreaterThan(0));
  };
  it("is titled Left to see with the city, and counts what is left", async () => {
    await open();
    expect(host.textContent).toContain("Left to see · Lisbon");
    expect(host.textContent).toContain("3 left");
    expect(host.querySelector("[role=tablist][aria-label='Days of the trip']")).toBeNull();
  });
  it("offers the cities only when two have something left", async () => {
    await open();
    const tabs = [...host.querySelectorAll<HTMLElement>("[data-left-city]")];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(["Lisbon 3", "Porto 2"]);
    click(tabs[1]);
    expect(onCity).toHaveBeenCalledWith("porto");
  });
  it("counts a tick not yet sent in the cities", async () => {
    await open({ online: false });
    click(row("a").querySelector(".ld-tick"));
    const tabs = [...host.querySelectorAll<HTMLElement>("[data-left-city]")];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(["Lisbon 2", "Porto 2"]);
  });
  it("a one-city trip has no switcher", async () => {
    mount({ leftovers: { onCity } });
    await vi.waitFor(() => expect(names().length).toBeGreaterThan(0));
    expect(host.querySelector("[data-left-city]")).toBeNull();
  });
  it("a come-back row says skipped last time", async () => {
    await open();
    expect(row("c").textContent).toContain("skipped last time");
    expect(row("a").textContent).not.toContain("skipped last time");
  });
  it("the second action reads Not now, and Skip is gone", async () => {
    await open();
    click(row("a").querySelector(".ld-name"));
    expect(row("a").textContent).toContain("Not now");
    expect(button("Skip")).toBeUndefined();
  });
  it("has no Add stop, Best order, Fix my day chips, grab handles, Move to day or Remove", async () => {
    await open({ orderTools: true, fixDay: vi.fn() });
    click(row("a").querySelector(".ld-name"));
    for (const label of ["Add stop", "Best order", "Remove"]) expect(button(label)).toBeUndefined();
    expect(chips()).toBeNull();
    expect(row("a").textContent).not.toContain("Move to");
    const grips = [...row("a").querySelectorAll<HTMLButtonElement>("[data-act=grip]")];
    expect(grips.every((g) => g.disabled)).toBe(true);
  });
  it("shows the pulse while the order is on its way, then the list", async () => {
    let answer!: (a: { orderedIds: string[]; beforeMeters: number; afterMeters: number }) => void;
    api.suggestStopOrder = vi.fn(() => new Promise((r) => (answer = r)));
    mount({ trip: twoCities(), leftovers: { onCity }, orderTools: true });
    await settle();
    expect(host.querySelector('[data-testid="ld-ordering"][aria-busy="true"]')).not.toBeNull();
    expect(names()).toEqual([]);
    expect(host.textContent).not.toContain("Nothing left to see");
    expect(host.textContent).toContain("Ordering your stops…");
    expect(host.textContent).not.toContain("0 left");
    answer({ orderedIds: ["f", "a", "c"], beforeMeters: 9, afterMeters: 5 });
    await vi.waitFor(() => expect(names()).toEqual(["f", "a", "c"]));
  });
  it("draws no end state before the walk is built", () => {
    mount({ trip: twoCities(), leftovers: { onCity } });
    expect(host.textContent).not.toContain("Nothing left to see");
    expect(host.textContent).not.toContain("All seen");
  });
  it("ends with All seen in Lisbon and a way to Porto", async () => {
    await open();
    for (const id of ["a", "c", "f"]) click(row(id).querySelector(".ld-tick"));
    await vi.waitFor(() => expect(host.textContent).toContain("All seen in Lisbon"));
    click(
      [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("2 left in Porto")),
    );
    expect(onCity).toHaveBeenCalledWith("porto");
  });
  it("ends a finished trip with the Every stop stamp", async () => {
    const t = { ...twoCities(), finishedAt: "2026-04-12T12:00:00.000Z" } as Trip;
    const lastOne = ["a", "c", "d", "e"].reduce(
      (trip, id) => withStopMark(trip, id, "done", "2026-04-12T12:00:00.000Z"),
      t,
    );
    mount({ trip: lastOne, leftovers: { onCity } });
    await vi.waitFor(() => expect(names()).toEqual(["f"]));
    click(row("f").querySelector(".ld-tick"));
    await vi.waitFor(() => expect(host.textContent).toContain("All seen in Lisbon"));
    expect(host.querySelector('[data-testid="trip-stamp"]')?.textContent).toMatch(/^Every stop · /);
  });
  it("a trip with nothing left says so", async () => {
    const none = ["a", "c", "d", "e", "f"].reduce(
      (trip, id) => withStopMark(trip, id, "done"),
      twoCities(),
    );
    mount({ trip: none, leftovers: { onCity }, onOverview: vi.fn() });
    await vi.waitFor(() => expect(host.textContent).toContain("Nothing left to see"));
    expect(names()).toEqual([]);
    // Nothing left keeps the way to Overview.
    expect(host.querySelector('[data-testid="ld-overview"]')).not.toBeNull();
  });
  it("keeps a tick made offline on the device, then sends it with its stop's own day and time", async () => {
    signInAs("ana");
    // The connection is gone: the tick's one try fails, and it waits on the device.
    api.markStop.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const [net, setNet] = createSignal(false);
    await open({ online: net });
    vi.useFakeTimers({ toFake: ["Date"] });
    const tickedAt = new Date("2026-12-17T10:00:00Z").getTime();
    vi.setSystemTime(tickedAt);
    // f is on day 3: neither the walk's own "left:" day nor the screen's opening day.
    click(row("f").querySelector(".ld-tick"));
    await vi.waitFor(() => expect(api.markStop).toHaveBeenCalledTimes(1));
    await settle();
    expect(host.textContent).toContain("Ticks are kept on this device and sent later.");
    const kept = Object.keys(localStorage).filter((k) => k.startsWith("loci.liveday.marks"));
    expect(kept).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(kept[0])!)).toMatchObject({
      dayId: "d3",
      status: "done",
      at: tickedAt,
    });
    // Back online half an hour later: the kept tick goes out with the time it was made.
    vi.setSystemTime(tickedAt + 30 * 60_000);
    setNet(true);
    flush();
    await vi.waitFor(() => expect(api.markStop).toHaveBeenCalledTimes(2));
    const sent = { tripId: "t1", dayId: "d3", stopId: "f", status: "done", markedAt: tickedAt };
    expect(api.markStop).toHaveBeenNthCalledWith(1, sent);
    expect(api.markStop).toHaveBeenNthCalledWith(2, sent);
    await vi.waitFor(() => {
      flush();
      expect(host.textContent).not.toContain("kept on this device");
    });
  });
  it("reports the walk as left, with no day number and no city", async () => {
    captured.calls.length = 0;
    await open();
    const opened = captured.calls.find(([n]) => n === "live_day_opened")![1];
    expect(opened).toMatchObject({ day: undefined, left: true });
    expect(JSON.stringify(opened)).not.toMatch(/Lisbon|Porto/);
  });
  it("reports the walk once, however many ticks follow", async () => {
    captured.calls.length = 0;
    await open();
    click(row("a").querySelector(".ld-tick"));
    click(row("f").querySelector(".ld-tick"));
    await vi.waitFor(() => expect(api.markStop).toHaveBeenCalledTimes(2));
    await settle();
    await settle();
    expect(captured.calls.filter(([n]) => n === "live_day_opened")).toHaveLength(1);
  });
  it("the day screen without leftovers is unchanged", () => {
    mount();
    expect(host.querySelector("[role=tablist][aria-label='Days of the trip']")).not.toBeNull();
    expect(host.textContent).not.toContain("Left to see");
    click(row(names()[0]!).querySelector(".ld-name"));
    expect(button("Skip")).toBeDefined();
  });
});
