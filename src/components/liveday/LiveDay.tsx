import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { Check, ChevronDown, ExternalLink, Plus, Route, Utensils, WifiOff, X } from "~/ui/icons";
import LazyPart, { PartMissing } from "~/components/LazyPart";
import FixChips, { useFixDay } from "~/components/fixday/FixChips";
import { fixChipsFor, type FixRole } from "~/lib/fixday/eligible";
import { capture } from "~/lib/analytics";
import { useUserLocationIfAny } from "~/contexts/LocationContext";
import type { MapRouteLeg, POI } from "~/components/features/Map/types";
import type { Trip } from "@/lib/api/trips";
import { cheapestInsert, extraMinutes } from "@/lib/liveday/cheapest-insert";
import { positionOf } from "@/lib/liveday/day-model";
import { placesNear, type DayPlace } from "@/lib/liveday/day-places";
import { directionsFetcher } from "@/lib/liveday/directions";
import { firstDayOfCity } from "@/lib/liveday/leftovers";
import { progressOf, stampOf } from "@/lib/trips/progress";
import { doneSummary, foldSummary } from "@/lib/liveday/fold";
import { highlightOf } from "@/lib/trips/edit-highlights";
import { currentOfflineUserId } from "@/lib/trip-offline-cache";
import { mapsSurface } from "@/lib/liveday/maps-handoff";
import type { LocationState } from "@/lib/liveday/origin";
import type { Coord, LiveStop, StopStatus } from "@/lib/liveday/types";
import ArrivalCard from "./ArrivalCard";
import BestOrderCard from "./BestOrderCard";
import { createLiveDay, type LiveDayController } from "./controller";
import DaySwitcher from "./DaySwitcher";
import LeftSwitcher from "./LeftSwitcher";
import MapFrame from "./MapFrame";
import PlaceCard from "./PlaceCard";
import { aria, formatDistance, formatTime, MODE_LABEL, pinLabel } from "./format";
import { locationFromContext } from "./location";
import ModeTabs from "./ModeTabs";
import { createOnline } from "./online";
import StartRow, { startName } from "./StartRow";
import StopRow from "./StopRow";
import type { LiveDayApi, LiveDayProps, LiveLocation } from "./types";
import { useRowDrag } from "./useRowDrag";
import "./liveday.css";

/** A search result's latitude or longitude, which older answers send as text. */
const coord = (v: unknown) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};

const loadMap = () => import("~/components/features/Map/Map");
// The page's own search-and-add panel, fetched when "Add stop" is first tapped.
const loadPicker = () => import("~/components/trip/PlacePicker");

/** Below this width the screen is a map with a sheet over it. */
const PHONE_WIDTH = 768;
const PEEK_PX = 120;
const HALF_MIN_PX = 448;
type Snap = "peek" | "half" | "full";
const SNAPS: readonly Snap[] = ["peek", "half", "full"];

// Pins: coral for what comes next, ink for the rest of the route, grey for what is behind.
const PIN_NEXT = "#E2664A";
const PIN_OPEN = "#2B3644";
const PIN_OFF = "#98A1A8";
const PIN_START = "#3F6A93";
const START_PIN_ID = "__start";
const HOTEL_PIN_ID = "__hotel";
/** The search's other places carry this before their own id. */
const PLACE_PIN = "place:";
const PIN_PLACE: Record<DayPlace["kind"], string> = {
  food: "#B7791F",
  sight: "#6B5B95",
  hotel: PIN_START,
};
const HELD_PIN_ID = "__held";
/** What a held point is called when the traveller gives it no name. */
const HELD_NAME = "Pinned point";
/** The longest name a stop may have (AddStop). */
const MAX_NAME = 300;

const NO_LOCATION: LiveLocation = {
  state: (): LocationState => ({ status: "unavailable" }),
  fix: () => null,
  watch: () => () => {},
};

function Skeleton() {
  return (
    <div
      class="ld-root"
      data-layout={
        typeof window !== "undefined" && window.innerWidth < PHONE_WIDTH ? "phone" : "desktop"
      }
      aria-busy="true"
      aria-label="Loading the day"
    >
      <div class="ld-map">
        <div class="ld-skeleton h-full w-full" style={{ "border-radius": "0" }} />
      </div>
      <div class="ld-panel">
        <div class="space-y-3 p-4">
          <div class="ld-skeleton h-10 w-2/3" />
          <div class="ld-skeleton h-12 w-full" />
          <For each={[0, 1, 2, 3]}>{() => <div class="ld-skeleton h-14 w-full" />}</For>
        </div>
      </div>
    </div>
  );
}

/**
 * One day of a trip as a map you can reorder, walk and tick off.
 *
 * The host supplies the trip and the server calls (see `LiveDayProps`); this
 * screen fetches nothing by itself except street routes.
 */
export default function LiveDay(props: LiveDayProps) {
  return (
    <Show when={!props.loading && props.trip} fallback={<Skeleton />}>
      {(trip) => <Screen {...props} trip={trip()} />}
    </Show>
  );
}

/**
 * The chips with the ticks they flush and drop. Mounted only when the day gets
 * chips for a role, so the hook runs for no viewer, travel day or other day.
 *
 * Each host (this, the Today band, the Overview) owns its own controller. The
 * inline result row and its Undo are lost on a switch of view; the toast still
 * offers Undo, and a second run of the same fix is answered by the server's
 * Aborted.
 */
function FixBlock(props: {
  trip: Trip;
  dayId: string;
  api: LiveDayApi;
  role: () => FixRole;
  online: () => boolean;
  ctl: LiveDayController;
  onTrip: (trip: Trip) => void;
  preset?: LiveDayProps["fixPreset"];
}) {
  const fix = useFixDay({
    trip: () => props.trip,
    dayId: () => props.dayId,
    role: () => props.role(),
    online: () => props.online(),
    deps: {
      fixDay: (i) => props.api.fixDay!(i),
      fetchTrip: (id) => props.api.fetchTrip(id),
    },
    flush: () => props.ctl.flushForFix(),
    dropTicks: (ids) => props.ctl.dropTicks(ids),
    onTrip: (t) => props.onTrip(t),
  });
  // The strip's border and spacing are the section's own: with the switch off
  // FixChips draws nothing, and an empty bordered wrapper would be left behind.
  return (
    <FixChips
      fix={fix}
      role={props.role()}
      online={props.online()}
      preset={props.preset}
      class="max-h-[40%] flex-none overflow-y-auto border-b border-border px-4 py-2"
    />
  );
}

function Screen(props: LiveDayProps & { trip: Trip }) {
  const fromContext = useUserLocationIfAny();
  const contextLocation = fromContext ? locationFromContext(fromContext) : NO_LOCATION;
  const source = createMemo(() => props.location ?? contextLocation);
  const location: LiveLocation = {
    state: () => source().state(),
    fix: () => source().fix(),
    watch: (opts) => source().watch(opts),
  };

  const browserOnline = createOnline();
  const online = () => props.online ?? browserOnline();

  const ctl = createLiveDay({
    trip: () => props.trip,
    dayId: () => props.dayId,
    access: () => props.access,
    accountId: () => (props.access === "signed_out" ? null : currentOfflineUserId()),
    signedInAs: currentOfflineUserId,
    api: () => props.api,
    location,
    online,
    fetchLegs: (points, mode, signal) =>
      (props.fetchLegs ?? directionsFetcher((url, init) => fetch(url, init)))(points, mode, signal),
    surface: () => mapsSurface(typeof navigator === "undefined" ? undefined : navigator.userAgent),
    movedFar: () => props.movedFar,
    orderTools: () => props.orderTools ?? false,
    orderToolsKnown: () => props.orderToolsKnown ?? true,
    leftovers: () => props.leftovers && { city: props.leftovers.city },
    onLeftCity: (k) => props.leftovers?.onCity(k),
    onTrip: (trip) => props.onTrip(trip),
    onMarkSaved: (stopId, status) => props.onMarkSaved(stopId, status),
    track: capture,
  });

  // The route's opening day is not the walk's: the walk has no Fix my day.
  const fixRole = () =>
    props.leftovers ? undefined : fixChipsFor(props.trip, props.dayId, new Date());
  /** Memos, so neither moves with the day (a new object on every tick) or the walk's city. */
  const inWalk = createMemo(() => !!props.leftovers);
  /** The walk has not drawn its list yet: not built, or waiting for its order. */
  const walkWaiting = createMemo(() => inWalk() && (ctl.day() === undefined || ctl.ordering()));

  let root: HTMLDivElement | undefined;
  let scroller: HTMLDivElement | undefined;
  let list: HTMLUListElement | undefined;

  const [layout, setLayout] = createSignal<"desktop" | "phone">("desktop");
  const [height, setHeight] = createSignal(0);
  const [snap, setSnap] = createSignal<Snap>("half");
  const [selectedId, setSelectedId] = createSignal<string | undefined>();
  const [pickerOpen, setPickerOpen] = createSignal(false);
  const [picking, setPicking] = createSignal(false);
  const [announce, setAnnounce] = createSignal("");
  /** A point held on the map, waiting for its name. */
  const [heldAt, setHeldAt] = createSignal<Coord | undefined>();
  const [heldName, setHeldName] = createSignal("");
  /** "Food & sights": the search's other places, drawn around the day. */
  const [placesOn, setPlacesOn] = createSignal(false);
  const [places, setPlaces] = createSignal<DayPlace[] | undefined>();
  const [loadingPlaces, setLoadingPlaces] = createSignal(false);
  const [pickedPlaceId, setPickedPlaceId] = createSignal<string | undefined>();
  /** Done and skipped stops are one line until the traveller opens it. */
  const [foldOpen, setFoldOpen] = createSignal(false);

  // ---- the device ----

  // A page being hidden may never come back: send a waiting order now.
  const hidden = () => {
    if (document.visibilityState === "hidden") void ctl.flush();
  };

  let closed = false;
  /** Every watch this screen holds; all are let go when it closes. */
  const watches: (() => void)[] = [];
  onSettled(() => {
    // Without `prompt`: this starts only if permission was already granted.
    watches.push(location.watch());
    window.addEventListener("pagehide", hidden);
    document.addEventListener("visibilitychange", hidden);

    const measure = () => {
      if (!root) return;
      const { width, height: h } = root.getBoundingClientRect();
      setLayout(width > 0 && width < PHONE_WIDTH ? "phone" : "desktop");
      setHeight(h);
    };
    measure();
    const sizes = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    if (root) sizes?.observe(root);

    return () => {
      closed = true;
      for (const release of watches) release();
      window.removeEventListener("pagehide", hidden);
      document.removeEventListener("visibilitychange", hidden);
      sizes?.disconnect();
    };
  });

  /** From a tap only: the browser may ask for permission here and nowhere else. */
  const useMyLocation = () => {
    watches.push(location.watch({ prompt: true }));
    ctl.setChoice({ kind: "my_location" });
  };

  // Once per day shown. What it reports is the day as it stood when it opened,
  // so those reads are deliberately not what re-runs it.
  createEffect(
    () => {
      // The walk reports itself once built, and never the route's opening day or a city.
      if (walkWaiting()) return undefined;
      const dayId = inWalk() ? undefined : props.dayId;
      return untrack(() => ({
        day: props.trip.days.find((d) => d.id === dayId)?.dayNumber,
        ...(inWalk() ? { left: true } : {}),
        access: props.access,
        stops: ctl.stops().length,
        open: ctl.openCount(),
        mode: ctl.mode(),
        start: ctl.start()?.kind ?? "none",
      }));
    },
    (opened) => {
      if (opened) capture("live_day_opened", opened);
    },
  );

  // ---- the sheet (phone) ----

  const phone = () => layout() === "phone";
  const snapPx = (s: Snap) => {
    const h = height();
    if (s === "peek") return PEEK_PX;
    // Tall enough for three stops under the header on a short screen, and
    // never so tall that the map is gone.
    if (s === "half") {
      return Math.max(PEEK_PX, Math.round(h * 0.58), Math.min(HALF_MIN_PX, h - 200));
    }
    return Math.max(PEEK_PX, h - 64);
  };
  const sheetPx = () => snapPx(snap());

  let resize: { id: number; startY: number; startPx: number; moved: boolean } | undefined;
  let panel: HTMLElement | undefined;

  const onGrabberDown = (e: PointerEvent) => {
    if (!phone()) return;
    e.preventDefault();
    resize = { id: e.pointerId, startY: e.clientY, startPx: sheetPx(), moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onGrabberMove = (e: PointerEvent) => {
    if (!resize || e.pointerId !== resize.id || !root || !panel) return;
    const dy = e.clientY - resize.startY;
    if (Math.abs(dy) > 4) resize.moved = true;
    if (!resize.moved) return;
    const px = Math.max(PEEK_PX, Math.min(snapPx("full"), resize.startPx - dy));
    panel.setAttribute("data-resizing", "");
    root.style.setProperty("--ld-sheet", `${px}px`);
  };
  const onGrabberUp = (e: PointerEvent) => {
    if (!resize || e.pointerId !== resize.id || !root || !panel) return;
    const { moved, startPx, startY } = resize;
    resize = undefined;
    panel.removeAttribute("data-resizing");
    if (!moved) {
      // A tap steps through the heights.
      setSnap(snap() === "peek" ? "half" : snap() === "half" ? "full" : "half");
    } else {
      const px = startPx - (e.clientY - startY);
      let nearest: Snap = "peek";
      for (const s of SNAPS) {
        if (Math.abs(snapPx(s) - px) < Math.abs(snapPx(nearest) - px)) nearest = s;
      }
      setSnap(nearest);
    }
    flush();
    root.style.setProperty("--ld-sheet", `${sheetPx()}px`);
  };
  const onGrabberKey = (e: KeyboardEvent) => {
    const i = SNAPS.indexOf(snap());
    const next =
      e.key === "ArrowUp" ? SNAPS[i + 1] : e.key === "ArrowDown" ? SNAPS[i - 1] : undefined;
    if (!next) return;
    e.preventDefault();
    setSnap(next);
  };

  // ---- labels, pins and lines ----

  const labels = createMemo(() => new Map(ctl.stops().map((s, i) => [s.id, pinLabel(i)])));
  const labelOf = (stopId: string) => labels().get(stopId);

  // The other places worth drawing: near this day, and not on the trip yet.
  const shownPlaces = createMemo((): DayPlace[] => {
    const all = places();
    const day = ctl.day();
    if (!placesOn() || !all || !day) return [];
    const onTrip = (props.trip?.days ?? []).flatMap((d) => d.stops.map((s) => s.name));
    return placesNear(all, day, onTrip);
  });
  const pickedPlace = () => shownPlaces().find((p) => p.id === pickedPlaceId());
  // Where a picked place would go, and what it would add to the walk.
  const placeInsert = createMemo(() => {
    const place = pickedPlace();
    const day = ctl.day();
    if (!place || !day) return undefined;
    const stops = day.stops.map((s, i) => ({
      id: s.id,
      orderIndex: i,
      latitude: s.position?.latitude,
      longitude: s.position?.longitude,
      mark: s.status,
    }));
    const at = cheapestInsert({ stops }, place.position);
    return at && { ...at, afterName: day.stops.find((s) => s.id === at.afterStopId)?.name };
  });

  const togglePlaces = () => {
    const on = !placesOn();
    setPlacesOn(on);
    capture("live_day_places_toggled", { on });
    if (!on) setPickedPlaceId(undefined);
    const load = props.loadPlaces;
    // An empty answer is asked again next time: the answers may still be
    // streaming in, or the last attempt found nothing to read.
    if (!on || places()?.length || loadingPlaces() || !load) return;
    setLoadingPlaces(true);
    load()
      .then((found) => {
        setPlaces(found);
        if (found.length === 0) setAnnounce("The search found no other places for this trip.");
      })
      .catch(() => {
        setPlacesOn(false);
        setAnnounce("We couldn't load the search's other places. Try again.");
      })
      .finally(() => setLoadingPlaces(false));
  };

  const addMapPlace = () => {
    const place = pickedPlace();
    if (!place) return;
    const at = placeInsert();
    const stop = {
      name: place.name,
      poiId: place.poiId,
      latitude: place.position.latitude,
      longitude: place.position.longitude,
      address: place.address,
    };
    if (!ctl.addStop(stop, "map_place", at?.afterStopId)) return;
    setPickedPlaceId(undefined);
    setAnnounce(
      at?.afterName
        ? `${place.name} added to the day, after ${at.afterName}.`
        : `${place.name} added to the end of the day.`,
    );
  };

  const startAtPlace = () => {
    const place = pickedPlace();
    if (!place) return;
    ctl.setChoice({ kind: "place", name: place.name, position: place.position });
    setPickedPlaceId(undefined);
    setAnnounce(`The day now starts at ${place.name}.`);
  };

  const pins = createMemo((): POI[] => {
    const next = ctl.nextStopId();
    const out: POI[] = ctl.stops().flatMap((s) =>
      s.position
        ? [
            {
              id: s.id,
              name: s.name,
              category: "",
              latitude: s.position.latitude,
              longitude: s.position.longitude,
              label: labelOf(s.id),
              color: s.status !== "open" ? PIN_OFF : s.id === next ? PIN_NEXT : PIN_OPEN,
            },
          ]
        : [],
    );
    const start = ctl.start();
    // The hotel is always on the map, one pin whether or not the route starts there.
    const hotel = ctl.day()?.hotel;
    if (hotel) {
      out.push({
        id: HOTEL_PIN_ID,
        name: hotel.name,
        category: "",
        latitude: hotel.position.latitude,
        longitude: hotel.position.longitude,
        label: "H",
        color: PIN_START,
      });
    }
    // The search's other places go first, so they draw under the day's own
    // pins; one made the start is drawn as the start.
    const startAt = start && "position" in start ? start.position : undefined;
    const under: POI[] = [];
    for (const place of shownPlaces()) {
      if (
        startAt?.latitude === place.position.latitude &&
        startAt.longitude === place.position.longitude
      ) {
        continue;
      }
      under.push({
        id: PLACE_PIN + place.id,
        name: place.name,
        category: place.kind,
        latitude: place.position.latitude,
        longitude: place.position.longitude,
        label: "•",
        color: PIN_PLACE[place.kind],
      });
    }
    // A point held on the map, while it waits for its name.
    const held = heldAt();
    if (held) {
      out.push({
        id: HELD_PIN_ID,
        name: "New point",
        category: "",
        latitude: held.latitude,
        longitude: held.longitude,
        label: "+",
        color: PIN_START,
      });
    }
    // "My location" is the dot; a stop and the hotel are already pins.
    if (start && (start.kind === "place" || start.kind === "map_point")) {
      out.push({
        id: START_PIN_ID,
        name: startName(start, labelOf),
        category: "",
        latitude: start.position.latitude,
        longitude: start.position.longitude,
        label: "•",
        color: PIN_START,
      });
    }
    return [...under, ...out];
  });

  const routeLegs = createMemo((): MapRouteLeg[] => {
    const legs = ctl.legs();
    // Where to go now is drawn strong; the rest of the day steps back. A
    // route that begins at the next stop has no leg into it: its first leg
    // is then the one to walk.
    const toNext = legs.findIndex((leg) => leg.toStopId === ctl.nextStopId());
    const strong = Math.max(0, toNext);
    return legs.map((leg, i) => ({
      coordinates: leg.line.coordinates.map((c): [number, number] => [c[0], c[1]]),
      dashed: leg.dashed,
      faint: i !== strong,
    }));
  });

  /**
   * What the camera frames besides the pins: the start, which is no pin when
   * it is "my location". Keyed by the kind of start, so walking does not
   * move the map on every fix.
   */
  const fitExtra = createMemo(
    (): { key: string; points: [number, number][] } => {
      const start = ctl.start();
      if (!start) return { key: "none", points: [] };
      return {
        key: start.kind === "my_location" ? "me" : `${start.kind}:${start.stopId ?? ""}`,
        points: [[start.position.longitude, start.position.latitude]],
      };
    },
    { equals: (a, b) => a.key === b.key },
  );

  const userDot = createMemo(() => {
    const state = location.state();
    return state.status === "granted" ? state.position : null;
  });

  /** Somewhere to open the map on; nothing when the day gives no clue at all. */
  const center = createMemo((): [number, number] | undefined => {
    const first = pins().find((p) => !p.id?.startsWith(PLACE_PIN));
    if (first) return [Number(first.longitude), Number(first.latitude)];
    const left = ctl.left();
    const day = left
      ? left.cityKey === undefined
        ? undefined
        : firstDayOfCity(props.trip, left.cityKey)
      : props.trip.days.find((d) => d.id === props.dayId);
    const city = day && positionOf({ latitude: day.cityLat, longitude: day.cityLon });
    return city ? [city.longitude, city.latitude] : undefined;
  });

  const padding = createMemo(() =>
    // What the half-height sheet covers. A full sheet hides the map anyway, and
    // padding by it would leave the pins no room: Mapbox gives up on such a fit.
    phone() ? { bottom: Math.min(sheetPx(), snapPx("half")) } : undefined,
  );

  // ---- selecting ----

  const select = (stopId: string | undefined, from: "list" | "map") => {
    setSelectedId(from === "list" && selectedId() === stopId ? undefined : stopId);
    if (from !== "map" || !stopId) return;
    if (phone() && snap() === "peek") setSnap("half");
    // A grey pin is a folded stop: open the fold to show it.
    if (ctl.foldedStops().some((s) => s.id === stopId)) setFoldOpen(true);
    flush();
    rowOf(stopId)?.scrollIntoView({ block: "nearest" });
  };

  const rowOf = (stopId: string) =>
    root?.querySelector<HTMLElement>(`[data-id="${CSS.escape(stopId)}"]`) ?? undefined;

  const onMapSelect = (poi: POI) => {
    if (poi.id.startsWith(PLACE_PIN)) {
      setPickedPlaceId(poi.id.slice(PLACE_PIN.length));
      if (phone() && snap() === "full") setSnap("half");
      return;
    }
    if (poi.id !== START_PIN_ID && poi.id !== HOTEL_PIN_ID && poi.id !== HELD_PIN_ID) {
      select(poi.id, "map");
    }
  };

  /**
   * A tick or a skip. The row leaves its list (it folds, or comes back), so
   * the keyboard's focus is put somewhere that still exists.
   */
  const mark = (stopId: string, status: StopStatus) => {
    const at = ctl.openStops().findIndex((s) => s.id === stopId);
    const focused = rowOf(stopId)?.contains(document.activeElement) ?? false;
    ctl.mark(stopId, status);
    if (!focused) return;
    flush();
    if (root?.contains(document.activeElement) && document.activeElement !== document.body) return;
    const near = ctl.openStops()[Math.max(0, at)] ?? ctl.openStops().at(-1);
    const target =
      rowOf(stopId)?.querySelector<HTMLElement>(".ld-tick") ??
      (near && rowOf(near.id)?.querySelector<HTMLElement>(".ld-tick")) ??
      root?.querySelector<HTMLElement>(".ld-fold");
    target?.focus();
  };

  /** A finger held on the map (or a right-click): name the point, then it joins the day. */
  const onMapHold = (at: Coord) => {
    if (picking() || !ctl.canAdd() || !online()) return;
    setHeldName("");
    setHeldAt(at);
    if (phone() && snap() === "full") setSnap("half");
  };

  const addHeld = () => {
    const at = heldAt();
    if (!at) return;
    const name = heldName().trim().slice(0, MAX_NAME) || HELD_NAME;
    if (!ctl.addStop({ name, latitude: at.latitude, longitude: at.longitude }, "long_press")) {
      return;
    }
    setHeldAt(undefined);
    setAnnounce(`${name} added to the end of the day.`);
  };

  const onMapClick = (at: { latitude: number; longitude: number }) => {
    if (!picking()) return;
    setPicking(false);
    ctl.setChoice({ kind: "map_point", position: at });
  };

  // ---- reordering ----

  const drag = useRowDrag({
    list: () => list,
    scroller: () => scroller,
    root: () => root,
    targets: () =>
      [...(root?.querySelectorAll<HTMLElement>("[data-day-id]") ?? [])].filter(
        (el) => el.dataset.dayId !== props.dayId,
      ),
    enabled: () => ctl.canReorder(),
    onDrop: (from, to) => {
      const moved = ctl.openStops()[from];
      if (!ctl.reorder(from, to, "drag") || !moved) return;
      // In the same turn as the transforms were cleared, so the rows never flash.
      flush();
      setAnnounce(`${moved.name} moved to stop ${to + 1} of ${ctl.openCount()} left.`);
    },
    onDropOnTarget: (from, target) => {
      const moved = ctl.openStops()[from];
      const toDayId = target.dataset.dayId;
      if (!moved || !toDayId) return;
      if (!ctl.moveToDay(moved.id, toDayId, "drag")) return;
      flush();
      sayMovedToDay(moved.name, toDayId);
    },
  });

  const otherDays = createMemo(() =>
    props.leftovers ? [] : props.trip.days.filter((d) => d.id !== props.dayId),
  );
  const sayMovedToDay = (name: string, toDayId: string) => {
    const day = props.trip.days.find((d) => d.id === toDayId);
    setAnnounce(`${name} moved to day ${day?.dayNumber ?? ""}.`);
  };

  /**
   * The same move without a drag, from the row's own buttons. The row leaves
   * the list, so the focus goes to the stop that took its place.
   */
  const moveToDay = (stopId: string, toDayId: string) => {
    const at = ctl.openStops().findIndex((s) => s.id === stopId);
    const moved = ctl.openStops()[at];
    if (!moved || !ctl.moveToDay(stopId, toDayId, "keyboard")) return;
    flush();
    const near = ctl.openStops()[at] ?? ctl.openStops().at(-1);
    const target =
      (near && rowOf(near.id)?.querySelector<HTMLElement>(".ld-name")) ??
      root?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    target?.focus();
    sayMovedToDay(moved.name, toDayId);
  };

  /** An arrow press. Focus follows the row, which the list has just moved in the document. */
  const moveBy = (stopId: string, dir: -1 | 1) => {
    const from = ctl.openStops().findIndex((s) => s.id === stopId);
    const act =
      document.activeElement instanceof HTMLElement
        ? document.activeElement.dataset.act
        : undefined;
    if (!ctl.reorder(from, from + dir, "keyboard")) return;
    flush();
    const row = rowOf(stopId);
    const again =
      (act && row?.querySelector<HTMLElement>(`[data-act="${act}"]:not(:disabled)`)) ||
      row?.querySelector<HTMLElement>('[data-act="grip"]');
    again?.focus();
    const name = ctl.openStops()[from + dir]?.name ?? "The stop";
    setAnnounce(`${name} moved to stop ${from + dir + 1} of ${ctl.openCount()} left.`);
  };

  /**
   * The host's Overview edits the same trip. An order still on its way must
   * land first, or the next edit there would be sent against an old version.
   * Capped, so a slow network never traps the traveller on this screen.
   */
  const leaveForOverview = () => {
    if (!ctl.saving()) {
      props.onOverview?.();
      return;
    }
    let left = false;
    const leave = () => {
      // `closed`: the screen went away by other means while this waited.
      if (left || closed) return;
      left = true;
      props.onOverview?.();
    };
    void ctl.flush().then(leave, leave);
    setTimeout(leave, 4000);
  };

  // ---- words ----

  const nextStop = createMemo(() => ctl.stops().find((s) => s.id === ctl.nextStopId()));
  const nextLeg = createMemo(() => {
    const id = ctl.nextStopId();
    return id ? ctl.legTo().get(id) : undefined;
  });
  /** The walk's close, in words: its end, or that nothing was left to walk. */
  const walkTitle = () => {
    if (walkWaiting()) return "Ordering your stops…";
    const left = ctl.left();
    if (left?.end) return left.end.title;
    return ctl.stops().length === 0 ? "Nothing left to see" : "No route yet";
  };
  /** The trip's progress as the walk shows it: ticks not yet confirmed included. */
  const progress = createMemo(() =>
    progressOf(props.trip, (id, server) => ctl.shownMark(id, server)),
  );
  const stamp = () =>
    progress().everyStop ? stampOf(props.trip, progress(), new Date()) : undefined;
  const hasPositions = () => ctl.stops().some((s) => s.position);
  const summary = () => {
    const all = ctl.stops().length;
    const open = ctl.openCount();
    const count = `${all} ${all === 1 ? "stop" : "stops"}`;
    // Under "Ordering your stops…" there is nothing to count yet.
    if (walkWaiting()) return "";
    if (props.leftovers) return `${open} left`;
    if (ctl.allDone()) return doneSummary(ctl.stops().map((s) => s.status));
    return open === all ? count : `${open} of ${all} left`;
  };

  // ---- adding a stop ----
  const [adding, setAdding] = createSignal(false);
  const dayNumber = () => props.trip.days.find((d) => d.id === props.dayId)?.dayNumber;
  const addPlace = (stop: Parameters<typeof ctl.addStop>[0], method: "search" | "named") => {
    if (ctl.addStop(stop, method)) setAdding(false);
  };

  const Row = (p: { stop: LiveStop; index: number; folded: boolean }) => (
    <StopRow
      stop={p.stop}
      label={labelOf(p.stop.id) ?? ""}
      index={p.index}
      count={ctl.openCount()}
      folded={p.folded}
      leg={p.folded ? undefined : ctl.legTo().get(p.stop.id)}
      next={!p.folded && p.stop.id === ctl.nextStopId()}
      selected={selectedId() === p.stop.id}
      canEdit={ctl.canEdit()}
      canReorder={ctl.canReorder()}
      canRemove={props.api.removeStop !== undefined && !props.leftovers}
      leftovers={!!props.leftovers}
      canLock={ctl.canLock()}
      onLock={(locked) => ctl.setLocked(p.stop.id, locked)}
      onSelect={() => select(p.stop.id, "list")}
      onMark={(status) => mark(p.stop.id, status)}
      onMove={(dir) => moveBy(p.stop.id, dir)}
      otherDays={otherDays()}
      onMoveToDay={(dayId) => moveToDay(p.stop.id, dayId)}
      onRemove={() => ctl.remove(p.stop.id)}
      onGrab={(e) => drag.start(e, p.index)}
      highlight={highlightOf(props.trip.id, p.stop.id)}
    />
  );

  return (
    <div
      class="ld-root"
      ref={root}
      data-layout={layout()}
      style={{ "--ld-sheet": `${sheetPx()}px` }}
    >
      <div class="ld-map">
        <Show
          when={center()}
          fallback={
            <div class="flex h-full items-center justify-center p-8 text-center text-sm text-muted-foreground">
              Nothing to put on the map yet.
            </div>
          }
        >
          {(at) => (
            <MapFrame load={loadMap}>
              {(LiveMap) => (
                <LiveMap
                  center={at()}
                  zoom={13}
                  pointsOfInterest={pins()}
                  selectedId={selectedId()}
                  onSelect={onMapSelect}
                  onMapClick={onMapClick}
                  onMapHold={onMapHold}
                  routeLegs={routeLegs()}
                  userDot={userDot()}
                  cameraPadding={padding()}
                  fitPoints={fitExtra().points}
                  fitKey={fitExtra().key}
                  enable3D={false}
                  cluster={false}
                  popups={false}
                  controls={false}
                  refitOn="ids"
                  selectBy="id"
                  fullBleed
                />
              )}
            </MapFrame>
          )}
        </Show>

        <div class="ld-float">
          <Show
            when={picking()}
            fallback={
              <Show
                when={heldAt() && ctl.canAdd()}
                fallback={
                  <Show
                    when={pickedPlace()}
                    fallback={
                      <Show when={ctl.arrived()}>
                        {(stop) => (
                          <ArrivalCard
                            name={stop().name}
                            onDone={() => ctl.mark(stop().id, "done", "arrival")}
                            onNotYet={() => ctl.notYet(stop().id)}
                          />
                        )}
                      </Show>
                    }
                  >
                    {(place) => (
                      <PlaceCard
                        place={place()}
                        extra={placeInsert() && extraMinutes(placeInsert()!.seconds)}
                        afterName={placeInsert()?.afterName}
                        onAdd={ctl.canAdd() && online() ? addMapPlace : undefined}
                        onStartHere={place().kind === "hotel" ? startAtPlace : undefined}
                        onClose={() => setPickedPlaceId(undefined)}
                      />
                    )}
                  </Show>
                }
              >
                <form
                  class="ld-card"
                  aria-labelledby="ld-held-title"
                  data-testid="ld-held-card"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addHeld();
                  }}
                >
                  <p id="ld-held-title" class="text-base font-semibold leading-snug">
                    Add this point to the day?
                  </p>
                  <p class="mt-1 text-xs text-muted-foreground">
                    It goes at the end of the day, on this spot. Give it a name you'll recognise.
                  </p>
                  <input
                    class="mt-3 h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label="Name"
                    placeholder={HELD_NAME}
                    maxlength={MAX_NAME}
                    data-testid="ld-held-name"
                    value={heldName()}
                    onInput={(e) => setHeldName(e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setHeldAt(undefined);
                    }}
                    ref={(el) => queueMicrotask(() => el.focus({ preventScroll: true }))}
                  />
                  <div class="mt-3 flex gap-2">
                    <button
                      type="submit"
                      class="ld-chip-btn ld-focus flex-1 justify-center"
                      data-strong
                      data-testid="ld-held-add"
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      class="ld-chip-btn ld-focus flex-1 justify-center"
                      onClick={() => setHeldAt(undefined)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </Show>
            }
          >
            <div class="ld-card flex items-center gap-3" role="status">
              <p class="min-w-0 flex-1 text-sm font-medium">Tap the map where the route starts.</p>
              <button
                type="button"
                class="ld-chip-btn ld-focus flex-none"
                onClick={() => setPicking(false)}
              >
                Cancel
              </button>
            </div>
          </Show>
        </div>
      </div>

      <section class="ld-panel" ref={panel} aria-label="The day's stops">
        <button
          type="button"
          class="ld-grabber"
          aria-label={`Stop list height: ${snap()}. Press the up or down arrow key to resize.`}
          onPointerDown={onGrabberDown}
          onPointerMove={onGrabberMove}
          onPointerUp={onGrabberUp}
          onPointerCancel={onGrabberUp}
          onKeyDown={onGrabberKey}
        />

        <Show
          when={ctl.left()}
          fallback={
            <DaySwitcher
              days={props.trip.days}
              dayId={props.dayId}
              onPick={props.onDayChange}
              onOverview={props.onOverview ? leaveForOverview : undefined}
              waiting={props.overviewWaiting}
            />
          }
        >
          {(left) => (
            <LeftSwitcher
              cityName={left().cityName}
              cities={left().cities}
              cityKey={left().cityKey ?? ""}
              onPick={ctl.pickLeftCity}
              onOverview={props.onOverview ? leaveForOverview : undefined}
              waiting={props.overviewWaiting}
            />
          )}
        </Show>

        <header class="flex min-h-[46px] flex-none items-center gap-3 border-b border-border px-4 py-1">
          <Show
            when={!ctl.allDone() && nextStop()}
            fallback={
              <div class="min-w-0">
                <p class="text-[0.9375rem] font-semibold leading-tight">
                  {props.leftovers
                    ? walkTitle()
                    : ctl.allDone()
                      ? "Day done"
                      : ctl.stops().length === 0
                        ? "No stops yet"
                        : "No route yet"}
                </p>
                <p class="font-coord mt-0.5 truncate text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
                  {summary()}
                </p>
              </div>
            }
          >
            {(stop) => (
              <>
                <span class="ld-badge font-coord flex-none" data-next aria-hidden="true">
                  {labelOf(stop().id)}
                </span>
                <div class="min-w-0 flex-1">
                  <p class="truncate text-[0.9375rem] font-semibold leading-tight">
                    <span class="font-normal text-muted-foreground">Next: </span>
                    {stop().name}
                  </p>
                  <p class="font-coord mt-0.5 truncate text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
                    <Show when={nextLeg()} fallback={summary()}>
                      {(leg) => (
                        <>
                          {leg().pending
                            ? "Finding the way…"
                            : `${formatTime(leg().seconds, leg().estimate)} ${MODE_LABEL[ctl.mode()].toLowerCase()} · ${formatDistance(leg().meters)}`}
                          {" · "}
                          {summary()}
                        </>
                      )}
                    </Show>
                  </p>
                </div>
              </>
            )}
          </Show>
        </header>

        <Show when={!walkWaiting() && ctl.left()}>
          {(left) => (
            <Show
              when={left().end?.next}
              fallback={
                <Show when={stamp()}>
                  {(st) => (
                    <div class="border-b border-border px-4 py-2">
                      <span
                        class="font-coord text-[0.6875rem] uppercase tracking-[0.12em] text-muted-foreground"
                        data-testid="trip-stamp"
                      >
                        {st().text}
                      </span>
                    </div>
                  )}
                </Show>
              }
            >
              {(next) => (
                <div class="border-b border-border px-4 py-2">
                  <button
                    type="button"
                    class="ld-chip-btn ld-focus"
                    onClick={() => ctl.pickLeftCity(next().key)}
                  >
                    {next().count} left in {next().name}
                  </button>
                </div>
              )}
            </Show>
          )}
        </Show>

        <Show when={props.api.fixDay ? fixRole() : undefined}>
          {(role) => (
            <FixBlock
              trip={props.trip}
              dayId={props.dayId}
              api={props.api}
              role={role}
              online={online}
              ctl={ctl}
              onTrip={props.onTrip}
              preset={props.fixPreset}
            />
          )}
        </Show>

        <div class="ld-scroll" ref={scroller}>
          <div class="space-y-2 px-3 pb-0.5 pt-1.5">
            {/* A finished day has nowhere left to go: no modes, no times. */}
            <Show when={!ctl.allDone()}>
              <ModeTabs
                mode={ctl.mode()}
                totals={ctl.totals()}
                hasRoute={ctl.route().length > 1}
                transitUrl={ctl.transit()?.url}
                onPick={ctl.setMode}
                onTransit={() =>
                  capture("itinerary_google_link_opened", {
                    has_trip: true,
                    surface: "live_day",
                    mode: "transit",
                  })
                }
              />
            </Show>

            <Show when={!online()}>
              <div class="ld-note" data-tone="warn" role="status">
                <WifiOff class="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
                <span>
                  You're offline. Times are estimates and the order can't be changed.
                  <Show when={ctl.canEdit()}> Ticks are kept on this device and sent later.</Show>
                </span>
              </div>
            </Show>
            <Show when={online() && ctl.keptTicks() > 0}>
              <div class="ld-note" role="status">
                Sending {ctl.keptTicks()} {ctl.keptTicks() === 1 ? "tick" : "ticks"} kept on this
                device.
              </div>
            </Show>
            <Show when={ctl.notice()}>
              {(notice) => (
                <div class="ld-note" data-tone="warn" role="alert">
                  <span class="min-w-0 flex-1">{notice().text}</span>
                  <button
                    type="button"
                    class="ld-icon-btn ld-focus -my-2 -mr-2 flex-none"
                    aria-label="Dismiss"
                    onClick={ctl.dismissNotice}
                  >
                    <X class="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </Show>
            <Show when={ctl.stops().length > 0 && !hasPositions()}>
              <div class="ld-note">
                None of these stops has a position yet, so there is no route to draw.
              </div>
            </Show>
          </div>

          <Show when={ctl.ordering()}>
            <div
              class="h-24 w-full animate-pulse bg-muted"
              aria-busy="true"
              data-testid="ld-ordering"
            />
          </Show>
          <Show
            when={ctl.stops().length > 0}
            fallback={
              <Show when={!props.leftovers}>
                <p class="px-4 py-8 text-center text-sm text-muted-foreground">
                  No stops on this day yet.
                </p>
              </Show>
            }
          >
            <Show
              when={!ctl.allDone()}
              fallback={
                // Nothing left to do: the whole day, as it went.
                <ul class="ld-list" aria-label="Stops, all done or skipped">
                  <For each={ctl.foldedStops()} keyed={(s) => s.id}>
                    {(stop) => <Row stop={stop()} index={-1} folded />}
                  </For>
                </ul>
              }
            >
              <Show when={ctl.foldedStops().length > 0}>
                <button
                  type="button"
                  class="ld-fold ld-focus"
                  data-plain={ctl.canEdit() ? undefined : ""}
                  aria-expanded={aria(foldOpen())}
                  aria-controls="ld-folded"
                  onClick={() => setFoldOpen((open) => !open)}
                >
                  <span />
                  <span class="ld-fold__mark" aria-hidden="true">
                    <Check class="h-3 w-3" stroke-width={3} />
                  </span>
                  <span class="ld-fold__text">
                    {foldSummary(ctl.foldedStops().map((s) => s.status))}
                    <ChevronDown
                      class="h-4 w-4 flex-none"
                      style={{ transform: foldOpen() ? "rotate(180deg)" : undefined }}
                      aria-hidden="true"
                    />
                  </span>
                </button>
                <Show when={foldOpen()}>
                  <ul id="ld-folded" class="ld-list" aria-label="Done and skipped stops">
                    <For each={ctl.foldedStops()} keyed={(s) => s.id}>
                      {(stop) => <Row stop={stop()} index={-1} folded />}
                    </For>
                  </ul>
                </Show>
              </Show>

              <Show when={ctl.day()}>
                {(day) => (
                  <StartRow
                    day={day()}
                    start={ctl.start()}
                    choice={ctl.choice()}
                    labelOf={labelOf}
                    plain={!ctl.canEdit()}
                    open={pickerOpen()}
                    onOpenChange={(open) => {
                      setPickerOpen(open);
                      if (open && phone()) setSnap("full");
                    }}
                    onPick={ctl.setChoice}
                    onMyLocation={useMyLocation}
                    onPickOnMap={() => {
                      setPickerOpen(false);
                      setPicking(true);
                      if (phone()) setSnap("peek");
                    }}
                    searchPlaces={props.searchPlaces}
                  />
                )}
              </Show>

              <ul class="ld-list" ref={list} aria-label="Stops still to do, in order">
                <For each={ctl.openStops()} keyed={(s) => s.id}>
                  {(stop, index) => <Row stop={stop()} index={index()} folded={false} />}
                </For>
              </ul>
            </Show>
          </Show>

          {/* Under the list, not over it: on a phone the stops come first. */}
          <div class="space-y-2 px-3 pt-3 empty:hidden">
            <Show when={props.access === "read_only"}>
              <div class="ld-note">
                Only the trip's owner can tick stops off or change the order.
              </div>
            </Show>
            <Show when={props.access === "signed_out"}>
              <div class="ld-note">
                <span class="min-w-0 flex-1">Sign in to tick stops off and change the order.</span>
                <a
                  class="ld-focus -my-1 inline-flex min-h-[44px] flex-none items-center rounded-lg px-2 font-semibold underline underline-offset-2"
                  href={props.signInHref ?? "/auth/signin"}
                >
                  Sign in
                </a>
              </div>
            </Show>
          </div>

          <Show when={adding() && ctl.canAdd() && online()}>
            <div
              id="ld-add-panel"
              class="px-3 pt-3"
              ref={(el) => queueMicrotask(() => el.scrollIntoView?.({ block: "nearest" }))}
            >
              <LazyPart
                load={loadPicker}
                loading={<div class="ld-skeleton h-[104px] rounded-xl" />}
                failed={(error, retry) => (
                  <PartMissing error={error} title="Couldn't load the search." onRetry={retry} />
                )}
              >
                {(PlacePicker) => (
                  <PlacePicker
                    cityName={ctl.day()?.city}
                    label={dayNumber() ? `Add to Day ${dayNumber()}` : "Add a stop"}
                    onSelect={(poi) =>
                      addPlace(
                        {
                          name: poi.name,
                          poiId: poi.id || undefined,
                          latitude: coord(poi.latitude),
                          longitude: coord(poi.longitude),
                          address: poi.address || undefined,
                        },
                        "search",
                      )
                    }
                    onAddUnknown={(name) => addPlace({ name }, "named")}
                    onCancel={() => setAdding(false)}
                  />
                )}
              </LazyPart>
            </div>
          </Show>

          <Show when={ctl.suggestion()}>
            {(suggestion) => (
              <div class="px-3 pt-3">
                <BestOrderCard
                  suggestion={suggestion()}
                  stops={ctl.stops()}
                  onUse={() => {
                    ctl.acceptSuggestion();
                    setAnnounce("The stops are in the shorter order.");
                  }}
                  onKeep={ctl.dismissSuggestion}
                />
              </div>
            )}
          </Show>

          <div class="flex flex-wrap items-center gap-2 px-3 pb-6 pt-3">
            <Show when={ctl.canAdd()}>
              <button
                type="button"
                class="ld-chip-btn ld-focus"
                data-testid="ld-add-stop"
                disabled={!online()}
                aria-expanded={aria(adding())}
                aria-controls="ld-add-panel"
                onClick={() => setAdding((was) => !was)}
              >
                <Plus class="h-4 w-4" aria-hidden="true" />
                Add stop
              </button>
            </Show>
            <Show when={!ctl.suggestion() && (ctl.canSuggestOrder() || ctl.asking())}>
              <button
                type="button"
                class="ld-chip-btn ld-focus"
                data-testid="ld-best-order"
                disabled={ctl.asking()}
                aria-busy={aria(ctl.asking())}
                onClick={() => void ctl.suggestOrder()}
              >
                <Route class="h-4 w-4" aria-hidden="true" />
                {ctl.asking() ? "Finding a shorter order…" : "Best order"}
              </button>
            </Show>
            <Show when={props.loadPlaces && ctl.day()}>
              <button
                type="button"
                class="ld-chip-btn ld-focus"
                data-testid="ld-places"
                aria-pressed={aria(placesOn())}
                aria-busy={aria(loadingPlaces())}
                onClick={togglePlaces}
              >
                <Utensils class="h-4 w-4" aria-hidden="true" />
                {loadingPlaces() ? "Finding places…" : "Food & sights"}
              </button>
            </Show>
            <Show when={ctl.handoff()}>
              {(handoff) => (
                <a
                  class="ld-chip-btn ld-focus"
                  href={handoff().url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    capture("itinerary_google_link_opened", {
                      has_trip: true,
                      surface: "live_day",
                      mode: ctl.mode(),
                    })
                  }
                >
                  Open in Google Maps
                  <ExternalLink class="h-4 w-4" aria-hidden="true" />
                </a>
              )}
            </Show>
            <Show when={adding() && ctl.canAdd() && online()}>
              <p class="w-full px-1 text-xs text-muted-foreground">
                Or hold a spot on the map (right-click on a computer) to add it there.
              </p>
            </Show>
            <Show when={ctl.handoff()?.note}>
              <p class="w-full px-1 text-xs text-muted-foreground">{ctl.handoff()?.note}.</p>
            </Show>
          </div>
        </div>

        <div class="sr-only" aria-live="polite">
          {announce()}
        </div>
      </section>
    </div>
  );
}
