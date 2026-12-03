import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Loading,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { ExternalLink, Plus, WifiOff, X } from "~/ui/icons";
import { lazyChunk } from "~/lib/lazyChunk";
import { capture } from "~/lib/analytics";
import { useUserLocationIfAny } from "~/contexts/LocationContext";
import type { MapRouteLeg, POI } from "~/components/features/Map/types";
import type { Trip } from "@/lib/api/trips";
import { positionOf } from "@/lib/liveday/day-model";
import { directionsFetcher } from "@/lib/liveday/directions";
import { mapsSurface } from "@/lib/liveday/maps-handoff";
import type { LocationState } from "@/lib/liveday/origin";
import ArrivalCard from "./ArrivalCard";
import { createLiveDay } from "./controller";
import DaySwitcher from "./DaySwitcher";
import { formatDistance, formatTime, MODE_LABEL, pinLabel } from "./format";
import { locationFromContext } from "./location";
import ModeTabs from "./ModeTabs";
import StartRow, { startName } from "./StartRow";
import StopRow from "./StopRow";
import type { LiveDayProps, LiveLocation } from "./types";
import { useRowDrag } from "./useRowDrag";
import "./liveday.css";

const LiveMap = lazyChunk(() => import("~/components/features/Map/Map"));

/** Below this width the screen is a map with a sheet over it. */
const PHONE_WIDTH = 768;
const PEEK_PX = 136;
type Snap = "peek" | "half" | "full";
const SNAPS: readonly Snap[] = ["peek", "half", "full"];

// Pins: coral for what comes next, ink for the rest of the route, grey for what is behind.
const PIN_NEXT = "#E2664A";
const PIN_OPEN = "#2B3644";
const PIN_OFF = "#98A1A8";
const PIN_START = "#3F6A93";
const START_PIN_ID = "__start";

const NO_LOCATION: LiveLocation = {
  state: (): LocationState => ({ status: "unavailable" }),
  fix: () => null,
  watch: () => () => {},
};

function Skeleton() {
  return (
    <div class="ld-root" aria-busy="true" aria-label="Loading the day">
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

function Screen(props: LiveDayProps & { trip: Trip }) {
  const fromContext = useUserLocationIfAny();
  const contextLocation = fromContext ? locationFromContext(fromContext) : NO_LOCATION;
  const source = createMemo(() => props.location ?? contextLocation);
  const location: LiveLocation = {
    state: () => source().state(),
    fix: () => source().fix(),
    watch: (opts) => source().watch(opts),
  };

  const [browserOnline, setBrowserOnline] = createSignal(
    typeof navigator === "undefined" || navigator.onLine,
  );
  const online = () => props.online ?? browserOnline();

  const ctl = createLiveDay({
    trip: () => props.trip,
    dayId: () => props.dayId,
    access: () => props.access,
    api: () => props.api,
    location,
    online,
    fetchLegs: (points, mode, signal) =>
      (props.fetchLegs ?? directionsFetcher((url, init) => fetch(url, init)))(points, mode, signal),
    surface: () => mapsSurface(typeof navigator === "undefined" ? undefined : navigator.userAgent),
    movedFar: () => props.movedFar,
    onTrip: (trip) => props.onTrip(trip),
    onMarkSaved: (stopId, status) => props.onMarkSaved?.(stopId, status),
    track: capture,
  });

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

  // ---- the device ----

  const up = () => setBrowserOnline(true);
  const down = () => setBrowserOnline(false);
  // A page being hidden may never come back: send a waiting order now.
  const hidden = () => {
    if (document.visibilityState === "hidden") void ctl.flush();
  };

  /** Every watch this screen holds; all are let go when it closes. */
  const watches: (() => void)[] = [];
  onSettled(() => {
    // Without `prompt`: this starts only if permission was already granted.
    watches.push(location.watch());
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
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
      for (const release of watches) release();
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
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
      const dayId = props.dayId;
      return untrack(() => ({
        day: props.trip.days.find((d) => d.id === dayId)?.dayNumber,
        access: props.access,
        stops: ctl.stops().length,
        open: ctl.openCount(),
        mode: ctl.mode(),
        start: ctl.start()?.kind ?? "none",
      }));
    },
    (opened) => capture("live_day_opened", opened),
  );

  // ---- the sheet (phone) ----

  const phone = () => layout() === "phone";
  const snapPx = (s: Snap) => {
    const h = height();
    if (s === "peek") return PEEK_PX;
    if (s === "half") return Math.max(PEEK_PX, Math.round(h * 0.56));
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
    // "My location" is the dot; a stop is already a pin.
    if (start && start.kind !== "my_location" && start.kind !== "stop") {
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
    return out;
  });

  const routeLegs = createMemo((): MapRouteLeg[] =>
    ctl.legs().map((leg) => ({
      coordinates: leg.line.coordinates.map((c): [number, number] => [c[0], c[1]]),
      dashed: leg.dashed,
    })),
  );

  const userDot = createMemo(() => {
    const state = location.state();
    return state.status === "granted" ? state.position : null;
  });

  /** Somewhere to open the map on; nothing when the day gives no clue at all. */
  const center = createMemo((): [number, number] | undefined => {
    const first = pins()[0];
    if (first) return [Number(first.longitude), Number(first.latitude)];
    const day = props.trip.days.find((d) => d.id === props.dayId);
    const city = day && positionOf({ latitude: day.cityLat, longitude: day.cityLon });
    return city ? [city.longitude, city.latitude] : undefined;
  });

  const padding = createMemo(() =>
    // Never so much that the pins have no room left: Mapbox gives up on such a fit.
    phone() ? { bottom: Math.min(sheetPx(), Math.round(height() * 0.5)) } : undefined,
  );

  // ---- selecting ----

  const select = (stopId: string | undefined, from: "list" | "map") => {
    setSelectedId(from === "list" && selectedId() === stopId ? undefined : stopId);
    if (from !== "map" || !stopId) return;
    if (phone() && snap() === "peek") setSnap("half");
    flush();
    list
      ?.querySelector<HTMLElement>(`[data-id="${CSS.escape(stopId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };

  const onMapSelect = (poi: POI) => {
    if (poi.id !== START_PIN_ID) select(poi.id, "map");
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
      const moved = ctl.stops()[from];
      if (!ctl.reorder(from, to, "drag") || !moved) return;
      // In the same turn as the transforms were cleared, so the rows never flash.
      flush();
      setAnnounce(`${moved.name} moved to stop ${to + 1} of ${ctl.stops().length}.`);
    },
    onDropOnTarget: (from, target) => {
      const moved = ctl.stops()[from];
      const toDayId = target.dataset.dayId;
      if (!moved || !toDayId) return;
      ctl.moveToDay(moved.id, toDayId);
      flush();
      const day = props.trip.days.find((d) => d.id === toDayId);
      setAnnounce(`${moved.name} moved to day ${day?.dayNumber ?? ""}.`);
    },
  });

  /** An arrow press. Focus follows the row, which the list has just moved in the document. */
  const moveBy = (stopId: string, dir: -1 | 1) => {
    const from = ctl.stops().findIndex((s) => s.id === stopId);
    const act =
      document.activeElement instanceof HTMLElement
        ? document.activeElement.dataset.act
        : undefined;
    if (!ctl.reorder(from, from + dir, "keyboard")) return;
    flush();
    const row = list?.querySelector<HTMLElement>(`[data-id="${CSS.escape(stopId)}"]`);
    const again =
      (act && row?.querySelector<HTMLElement>(`[data-act="${act}"]:not(:disabled)`)) ||
      row?.querySelector<HTMLElement>('[data-act="grip"]');
    again?.focus();
    const name = ctl.stops()[from + dir]?.name ?? "The stop";
    setAnnounce(`${name} moved to stop ${from + dir + 1} of ${ctl.stops().length}.`);
  };

  // ---- words ----

  const nextStop = createMemo(() => ctl.stops().find((s) => s.id === ctl.nextStopId()));
  const nextLeg = createMemo(() => {
    const id = ctl.nextStopId();
    return id ? ctl.legTo().get(id) : undefined;
  });
  const hasPositions = () => ctl.stops().some((s) => s.position);
  const summary = () => {
    const all = ctl.stops().length;
    const open = ctl.openCount();
    const city = ctl.day()?.city;
    const count = `${all} ${all === 1 ? "stop" : "stops"}`;
    const left = open === all ? count : `${open} of ${all} left`;
    return city ? `${city} · ${left}` : left;
  };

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
            <Loading fallback={<div class="ld-skeleton h-full w-full" />}>
              <LiveMap
                center={at()}
                zoom={13}
                pointsOfInterest={pins()}
                selectedId={selectedId()}
                onSelect={onMapSelect}
                onMapClick={onMapClick}
                routeLegs={routeLegs()}
                userDot={userDot()}
                cameraPadding={padding()}
                enable3D={false}
                cluster={false}
                popups={false}
                controls={false}
                refitOn="ids"
                fullBleed
              />
            </Loading>
          )}
        </Show>

        <div class="ld-float">
          <Show
            when={picking()}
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

        <DaySwitcher days={props.trip.days} dayId={props.dayId} onPick={props.onDayChange} />

        <header class="flex min-h-[60px] flex-none items-center gap-3 border-b border-border px-4 py-2">
          <Show
            when={!ctl.allDone() && nextStop()}
            fallback={
              <div class="min-w-0">
                <p class="text-[0.9375rem] font-semibold leading-tight">
                  {ctl.allDone()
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

        <div class="ld-scroll" ref={scroller}>
          <div class="space-y-2 px-3 pb-1 pt-3">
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

            <Show when={ctl.day()}>
              {(day) => (
                <StartRow
                  day={day()}
                  start={ctl.start()}
                  choice={ctl.choice()}
                  labelOf={labelOf}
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
            <Show when={ctl.allDone()}>
              <div class="ld-note" role="status">
                Every stop on this day is ticked off or skipped.
              </div>
            </Show>
          </div>

          <Show
            when={ctl.stops().length > 0}
            fallback={
              <p class="px-4 py-8 text-center text-sm text-muted-foreground">
                No stops on this day yet.
              </p>
            }
          >
            <ul class="ld-list" ref={list} aria-label="Stops, in order">
              <For each={ctl.stops()} keyed={(s) => s.id}>
                {(stop, index) => (
                  <StopRow
                    stop={stop()}
                    label={labelOf(stop().id) ?? ""}
                    index={index()}
                    count={ctl.stops().length}
                    leg={ctl.legTo().get(stop().id)}
                    next={stop().id === ctl.nextStopId() && !ctl.allDone()}
                    selected={selectedId() === stop().id}
                    canEdit={ctl.canEdit()}
                    canReorder={ctl.canReorder()}
                    canRemove={props.api.removeStop !== undefined}
                    onSelect={() => select(stop().id, "list")}
                    onMark={(status) => ctl.mark(stop().id, status)}
                    onMove={(dir) => moveBy(stop().id, dir)}
                    onRemove={() => void ctl.remove(stop().id)}
                    onGrab={(e) => drag.start(e, index())}
                  />
                )}
              </For>
            </ul>
          </Show>

          <div class="flex flex-wrap items-center gap-2 px-3 pb-6 pt-3">
            <Show when={ctl.canEdit() && props.onAddStop}>
              <button
                type="button"
                class="ld-chip-btn ld-focus"
                disabled={!online()}
                onClick={() => props.onAddStop?.(props.dayId)}
              >
                <Plus class="h-4 w-4" aria-hidden="true" />
                Add stop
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
