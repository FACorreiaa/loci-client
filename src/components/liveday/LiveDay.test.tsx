// @vitest-environment happy-dom
//
// The live day's panel, with the map left out: reordering by keyboard, ticks,
// the start falling back, read-only, the arrival offer, and location staying
// unasked until a tap.

import { TripPace } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { LocationProvider } from "~/contexts/LocationContext";
import type { Trip, TripStop } from "@/lib/api/trips";
import type { Fix } from "@/lib/liveday/arrival";
import type { LocationState } from "@/lib/liveday/origin";
import { saveStartPrefs } from "@/lib/liveday/origin";
import LiveDay from "./LiveDay";
import type { LiveDayAccess, LiveDayApi, LiveLocation } from "./types";

// mapbox-gl needs WebGL; the panel does not need the map.
vi.mock("~/components/features/Map/Map", () => ({ default: () => null }));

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
    removeStop: vi.fn(async () => makeTrip()),
    isConflict: () => false,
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
  opts: { access?: LiveDayAccess; location?: LiveLocation; trip?: Trip; online?: boolean } = {},
) => {
  const [trip, setTrip] = createSignal(opts.trip ?? makeTrip());
  dispose = render(
    () => (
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
        online={opts.online ?? true}
        location={opts.location ?? makeLocation().location}
        // No street answers in tests: every leg is an estimate.
        fetchLegs={() => Promise.reject(new Error("no network in tests"))}
      />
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
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

beforeEach(() => {
  localStorage.clear();
  api = makeApi();
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  vi.useRealTimers();
});

describe("LiveDay", () => {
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

  it("ticks a stop at once and sends it", () => {
    mount();
    click(row("a").querySelector(".ld-tick"));
    expect(row("a").getAttribute("data-status")).toBe("done");
    expect(api.markStop).toHaveBeenCalledWith({
      tripId: "t1",
      dayId: "d1",
      stopId: "a",
      status: "done",
    });
    // What comes next moves on to the next open stop.
    expect(host.querySelector("header")?.textContent).toContain("Casa Milà");
  });

  it("keeps a tick shown after the server has taken it", async () => {
    mount();
    click(row("a").querySelector(".ld-tick"));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    flush();
    expect(row("a").getAttribute("data-status")).toBe("done");
  });

  it("skips a stop from its row, and brings it back", () => {
    mount();
    click(row("b").querySelector(".ld-name"));
    click(button("Skip"));
    expect(row("b").getAttribute("data-status")).toBe("skipped");
    expect(api.markStop).toHaveBeenLastCalledWith(expect.objectContaining({ status: "skipped" }));
    click(button("Bring back"));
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
    expect(row("a").getAttribute("data-status")).toBe("done");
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

    click([...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-controls")));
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
