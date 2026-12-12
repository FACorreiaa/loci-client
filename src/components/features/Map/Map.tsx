import { Show, createEffect, onCleanup } from "solid-js";
import type { Point } from "geojson";
import mapboxgl from "mapbox-gl";
import { useTheme } from "~/contexts/ThemeContext";
import { apply3DConfig } from "./atmosphere";
import { fitToData, moveCameraTo, startItineraryFlyThrough } from "./camera";
import { shouldRefit, type CameraFollow } from "./refit";
import {
  DEFAULT_MAP_STYLE,
  FALLBACK_CENTER,
  LAYER_CLUSTER_COUNT,
  LAYER_CLUSTERS,
  LAYER_POINT_NUMBER,
  LAYER_POINTS,
  LAYER_ROUTES,
  LAYER_SIGNAL_HALO,
  LAYER_SIGNAL_POINTS,
  SOURCE_LIVE_ROUTE,
  SOURCE_POIS,
  SOURCE_ROUTES,
  SOURCE_SIGNALS,
  SOURCE_USER_DOT,
} from "./constants";
import { buildPoiData, buildRouteLegData, buildUserDotData, createPoiIndex } from "./data";
import { ensureLiveLayers } from "./layers/liveLayers";
import { toNum } from "./geo";
import { animateRoutes, ensurePoiLayers } from "./layers/poiLayers";
import { buildSignalData, ensureSignalLayers } from "./layers/signalLayers";
import { buildPopupContent } from "./popup";
import type { MapComponentProps, POI } from "./types";
import { MapErrorBoundary, MapUnavailable } from "./MapErrorBoundary";
import { MOBILE_MAP_WIDTH, resolveMapStyle } from "./style";
import { useMapLifecycle } from "./useMapLifecycle";

/** How long a finger stays still on the map before it counts as a hold. */
const HOLD_MS = 500;
/** How far it may wander meanwhile, in screen pixels. */
const HOLD_SLOP_PX = 12;

const setFeatureSelected = (map: mapboxgl.Map, fid: number | null, selected: boolean) => {
  if (fid == null) return;
  try {
    map.setFeatureState({ source: SOURCE_POIS, id: fid }, { selected });
  } catch {
    /* source may not be ready yet */
  }
};

const MapComponent = (props: MapComponentProps) => {
  // Defaults as accessors rather than `merge`: a caller passing an explicit
  // `undefined` (an optional prop forwarded from its own props) must still get
  // the default, and `merge` now lets that `undefined` win.
  const opt = {
    style: () => props.style ?? DEFAULT_MAP_STYLE,
    showRoutes: () => props.showRoutes ?? true,
    showAlerts: () => props.showAlerts ?? true,
    showStops: () => props.showStops ?? true,
    followColorMode: () => props.followColorMode ?? true,
    enable3D: () => props.enable3D ?? true,
    cinematic: () => props.cinematic ?? false,
    cluster: () => props.cluster ?? true,
    popups: () => props.popups ?? true,
    controls: () => props.controls ?? true,
    refitOn: () => props.refitOn ?? "data",
    // The live day's layers exist only on a map that is handed a route or a dot.
    live: () => props.routeLegs !== undefined || props.userDot !== undefined,
  };
  const theme = useTheme();
  let mapContainer: HTMLDivElement | undefined;
  let activeStyleUrl: string | undefined;
  let popup: mapboxgl.Popup | undefined;
  let updateTimer: ReturnType<typeof setTimeout> | undefined;
  let routeAnimFrame: number | undefined;
  let cancelFlyThrough: (() => void) | undefined;
  let handlersBound = false;
  // What the camera last fitted, and whether the user has steered since. See refit.ts.
  let follow: CameraFollow | null = null;
  // The pins the camera was last asked to show, for fitting them again.
  let fitted: POI[] = [];
  // Decided once at creation from the container width: phones get a gentler
  // pitch and no terrain.
  let isMobileMap = false;
  const index = createPoiIndex();
  let selectedFeatureId: number | null = null;

  const currentStyle = () =>
    resolveMapStyle({
      style: opt.style(),
      enable3D: opt.enable3D(),
      followColorMode: opt.followColorMode(),
      isDark: theme.isDark(),
    });

  const applySelection = (selectedId?: string) => {
    const map = lifecycle.map();
    if (!map) return;
    const byKey = props.selectBy === "id" ? index.featureIdById : index.featureIdByName;
    const nextId = selectedId ? (byKey.get(selectedId) ?? null) : null;
    if (selectedFeatureId === nextId) return;
    setFeatureSelected(map, selectedFeatureId, false);
    selectedFeatureId = nextId;
    setFeatureSelected(map, selectedFeatureId, true);

    if (nextId != null) {
      const entry = index.poiByFeatureId.get(nextId);
      if (entry) {
        const lngLat: [number, number] = [toNum(entry.poi.longitude), toNum(entry.poi.latitude)];
        moveCameraTo(map, { center: lngLat, zoom: Math.max(map.getZoom(), 14) }, "fly");
        if (!opt.popups()) return;
        popup
          ?.setLngLat(lngLat)
          .setDOMContent(
            buildPopupContent(entry.poi, entry.index, {
              isMobile: mapContainer ? mapContainer.offsetWidth < 768 : true,
              onActivate: props.onActivate,
            }),
          )
          .addTo(map);
      }
    } else {
      popup?.remove();
      // A map that fits only when its pins change would otherwise stay zoomed
      // in on the pin just let go of: show the whole day again.
      if (opt.refitOn() === "ids" && fitted.length > 0) {
        fitToData(map, fitted, mapContainer, props.cameraPadding, props.fitPoints);
      }
    }
  };

  /**
   * A held finger or a right-click, for callers that asked (adding a point).
   * Touch is timed here: not every browser turns a long press into a
   * `contextmenu`, and one that does would otherwise add the point twice.
   * Moving, a second finger or a pan lets go of the hold.
   */
  const bindHold = (map: mapboxgl.Map) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let from: mapboxgl.Point | undefined;
    let heldAt = 0;
    const onPin = (point: mapboxgl.Point) => {
      const layers = [LAYER_POINTS, LAYER_CLUSTERS].filter((id) => map.getLayer(id));
      return map.queryRenderedFeatures(point, { layers }).length > 0;
    };
    const letGo = () => {
      clearTimeout(timer);
      timer = undefined;
      from = undefined;
    };
    // eslint-disable-next-line solid/reactivity -- a map event handler: it reads the current props when the event fires
    map.on("touchstart", (e) => {
      letGo();
      if (!props.onMapHold || e.originalEvent.touches.length !== 1 || onPin(e.point)) return;
      from = e.point;
      const at = { latitude: e.lngLat.lat, longitude: e.lngLat.lng };
      timer = setTimeout(() => {
        timer = undefined;
        from = undefined;
        heldAt = Date.now();
        props.onMapHold?.(at);
      }, HOLD_MS);
    });
    map.on("touchmove", (e) => {
      if (from && (e.originalEvent.touches.length !== 1 || e.point.dist(from) > HOLD_SLOP_PX)) {
        letGo();
      }
    });
    map.on("touchend", letGo);
    map.on("touchcancel", letGo);
    map.on("dragstart", letGo);
    map.on("zoomstart", letGo);
    // eslint-disable-next-line solid/reactivity -- a map event handler: it reads the current props when the event fires
    map.on("contextmenu", (e) => {
      if (!props.onMapHold) return;
      e.originalEvent.preventDefault();
      // The long press just handled above, coming back as a context menu.
      if (Date.now() - heldAt < 1000 || onPin(e.point)) return;
      props.onMapHold({ latitude: e.lngLat.lat, longitude: e.lngLat.lng });
    });
  };

  const bindHandlers = (map: mapboxgl.Map) => {
    if (handlersBound) return;
    handlersBound = true;

    // Click a cluster -> zoom into it.
    map.on("click", LAYER_CLUSTERS, (e) => {
      const feature = e.features?.[0];
      const clusterId = feature?.properties?.cluster_id;
      const source = map.getSource(SOURCE_POIS) as mapboxgl.GeoJSONSource;
      if (clusterId == null) return;
      source.getClusterExpansionZoom(clusterId, (err, zoom) => {
        if (err) return;
        moveCameraTo(
          map,
          {
            center: (feature!.geometry as Point).coordinates as [number, number],
            zoom: zoom ?? map.getZoom() + 1,
          },
          "ease",
        );
      });
    });

    // Click a point -> select + popup.
    // eslint-disable-next-line solid/reactivity -- a map event handler: it reads the current props when the event fires
    map.on("click", LAYER_POINTS, (e) => {
      const feature = e.features?.[0];
      const fid = feature?.id as number | undefined;
      if (fid == null) return;
      const entry = index.poiByFeatureId.get(fid);
      if (!entry) return;
      props.onSelect?.(entry.poi, entry.index);
      applySelection(props.selectBy === "id" ? entry.poi.id : entry.poi.name);
    });

    // A tap that hit no pin, for callers that asked (picking a point on the map).
    // eslint-disable-next-line solid/reactivity -- a map event handler: it reads the current props when the event fires
    map.on("click", (e) => {
      if (!props.onMapClick) return;
      const layers = [LAYER_POINTS, LAYER_CLUSTERS].filter((id) => map.getLayer(id));
      if (map.queryRenderedFeatures(e.point, { layers }).length > 0) return;
      props.onMapClick({ latitude: e.lngLat.lat, longitude: e.lngLat.lng });
    });

    bindHold(map);

    const pointer = (layer: string) => {
      map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
    };
    pointer(LAYER_POINTS);
    pointer(LAYER_CLUSTERS);
  };

  const ensureLayers = (map: mapboxgl.Map) => {
    ensurePoiLayers(map, { cluster: opt.cluster() });
    ensureSignalLayers(map);
    if (opt.live()) ensureLiveLayers(map);
    bindHandlers(map);
  };

  /**
   * Layer visibility.
   *
   * Re-applied after ensureLayers rather than only when the toggle changes:
   * Mapbox Standard can re-emit its style and recreate the layers at their
   * default visibility, which would silently switch a layer the user turned off
   * back on.
   */
  const applyVisibility = (
    map: mapboxgl.Map,
    visible = { stops: opt.showStops(), routes: opt.showRoutes(), alerts: opt.showAlerts() },
  ) => {
    const set = (id: string, shown: boolean) => {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", shown ? "visible" : "none");
    };
    for (const id of [LAYER_CLUSTERS, LAYER_CLUSTER_COUNT, LAYER_POINTS, LAYER_POINT_NUMBER]) {
      set(id, visible.stops);
    }
    set(LAYER_ROUTES, visible.routes);
    for (const id of [LAYER_SIGNAL_HALO, LAYER_SIGNAL_POINTS]) {
      set(id, visible.alerts);
    }
  };

  /** The live day's route and dot, each in its own source: neither ever moves the camera. */
  const pushLive = (map: mapboxgl.Map, legs = props.routeLegs, dot = props.userDot) => {
    if (legs === undefined && dot === undefined) return;
    if (!map.getSource(SOURCE_POIS) && !map.isStyleLoaded()) return;
    ensureLiveLayers(map);
    map
      .getSource<mapboxgl.GeoJSONSource>(SOURCE_LIVE_ROUTE)
      ?.setData(buildRouteLegData(legs ?? []));
    map.getSource<mapboxgl.GeoJSONSource>(SOURCE_USER_DOT)?.setData(buildUserDotData(dot));
  };

  /** Update source data in place — no marker teardown/rebuild churn. */
  const updateData = (pois: POI[], fit = true) => {
    const map = lifecycle.map();
    if (!map) return;
    // Standard style reports isStyleLoaded() === false while imports finish, so
    // we cannot gate purely on it — that gate was eating the markers.
    //
    // But addSource *throws* outright before the style is ready, and the
    // debounced effect below can fire 80ms after the POIs arrive, which beats
    // style.load on a cold load and leaves a blank map. So: proceed once our
    // own source exists (proof the style came up, and isStyleLoaded may still
    // be lying), otherwise wait — onStyleReady calls updateData again the
    // moment the style lands, so nothing is lost by skipping here.
    if (!map.getSource(SOURCE_POIS) && !map.isStyleLoaded()) return;
    ensureLayers(map);
    const source = map.getSource<mapboxgl.GeoJSONSource>(SOURCE_POIS);
    if (!source) return;
    const { points, routes, valid } = buildPoiData(pois, index);
    source.setData(points);
    map.getSource<mapboxgl.GeoJSONSource>(SOURCE_ROUTES)?.setData(routes);
    if (routes.features.length > 0) {
      routeAnimFrame = animateRoutes(map, routeAnimFrame);
    }
    map
      .getSource<mapboxgl.GeoJSONSource>(SOURCE_SIGNALS)
      ?.setData(buildSignalData(props.alerts ?? []));
    pushLive(map);
    applyVisibility(map);
    // Follow the pins only while the user is not steering (refit.ts): a city
    // still streaming must not cancel the pan they just started.
    const ids = valid.map((p) => p.id ?? p.name);
    const sameIds =
      follow !== null && follow.ids.size === ids.length && ids.every((id) => follow!.ids.has(id));
    const refit =
      fit && (opt.refitOn() === "ids" ? ids.length > 0 && !sameIds : shouldRefit(follow, ids));
    fitted = valid;
    if (refit) fitToData(map, valid, mapContainer, props.cameraPadding, props.fitPoints);
    follow = { ids: new Set(ids), userMoved: refit ? false : (follow?.userMoved ?? false) };
    // Re-apply selection if the selected POI is still present.
    applySelection(props.selectedId);
  };

  const initialCenter = (): [number, number] => {
    if (Array.isArray(props.center) && props.center.length === 2) {
      const [lng, lat] = props.center;
      if (
        typeof lng === "number" &&
        typeof lat === "number" &&
        !isNaN(lng) &&
        !isNaN(lat) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180 &&
        !(lat === 0 && lng === 0)
      ) {
        return props.center;
      }
    }
    return FALLBACK_CENTER;
  };

  const lifecycle = useMapLifecycle({
    container: () => mapContainer,
    sentinelSourceId: SOURCE_POIS,
    mapOptions: () => {
      const initialStyle = currentStyle();
      activeStyleUrl = initialStyle;
      isMobileMap = (mapContainer?.offsetWidth ?? 0) < MOBILE_MAP_WIDTH;
      return {
        style: initialStyle,
        center: initialCenter(),
        zoom: props.zoom || 12,
        minZoom: props.minZoom || 2,
        maxZoom: props.maxZoom || 20,
        pitch: props.pitch ?? (opt.enable3D() ? (isMobileMap ? 40 : 48) : 0),
        bearing: opt.enable3D() ? -18 : 0,
        // Globe projection for a rounded-earth discovery view; antialias smooths
        // the edges of Standard's 3D buildings (a 3D map always loads Standard —
        // see resolveMapStyle).
        projection: opt.enable3D() ? "globe" : "mercator",
        antialias: true,
      };
    },
    // Controls and popup exist before any style event fires, matching the order
    // the map was originally built in — a selection arriving on the first
    // style.load must find a popup already there.
    onCreated: (map) => {
      map.getContainer().setAttribute("aria-label", "Map of itinerary points of interest");
      if (opt.controls()) {
        map.addControl(new mapboxgl.NavigationControl(), "top-right");
        map.addControl(
          new mapboxgl.GeolocateControl({
            positionOptions: { enableHighAccuracy: true },
            trackUserLocation: true,
            showUserHeading: true,
          }),
          "top-right",
        );
      }
      popup = new mapboxgl.Popup({ offset: 18, closeButton: true, closeOnClick: false });
      // A gesture or a control button carries originalEvent; our own fits and
      // fly-throughs do not, so they never count as the user steering.
      map.on("movestart", (e) => {
        if (e.originalEvent && follow) follow = { ...follow, userMoved: true };
      });
    },
    applyConfig: (map) => {
      if (opt.enable3D()) apply3DConfig(map, theme.isDark(), { terrain: !isMobileMap });
    },
    ensureLayers,
    onStyleReady: (map) => {
      updateData(props.pointsOfInterest, true);
      if (opt.cinematic()) {
        cancelFlyThrough?.();
        cancelFlyThrough = startItineraryFlyThrough(map, props.pointsOfInterest);
      }
    },
    onReattach: () => updateData(props.pointsOfInterest, false),
  });

  // The effects below push prop changes into a map that already exists. Each
  // compute returns plain values and each apply looks the map up itself: the
  // map is created once the tree has settled, which is after their first run,
  // and `onStyleReady` covers that first delivery.

  // Follow color mode. A 3D map stays on Standard and flips its light preset
  // (day/night) in place — no style reload, so our layers never have to re-attach. Only a
  // flat map swaps between the classic light/dark styles.
  createEffect(
    () => ({
      isDark: theme.isDark(),
      enable3D: opt.enable3D(),
      followColorMode: opt.followColorMode(),
      nextStyle: currentStyle(),
    }),
    ({ isDark, enable3D, followColorMode, nextStyle }) => {
      const map = lifecycle.map();
      if (!map) return;
      if (enable3D) {
        // Re-runs the whole (idempotent) config so the fog tint follows too.
        apply3DConfig(map, isDark, { terrain: !isMobileMap });
        return;
      }
      if (!followColorMode) return;
      if (activeStyleUrl === nextStyle) return;
      activeStyleUrl = nextStyle;
      map.setStyle(nextStyle);
    },
  );

  // React to POI changes — debounced, in-place source update (no churn).
  createEffect(
    () => props.pointsOfInterest,
    (pois) => {
      if (!lifecycle.map()) return;
      if (updateTimer) clearTimeout(updateTimer);
      updateTimer = setTimeout(() => {
        if (!lifecycle.map()) return;
        updateData(Array.isArray(pois) ? pois : [], true);
      }, 80);
    },
  );

  // React to alert changes — in place, and never refit the camera: a hazard
  // appearing must not yank the view away from what the user was looking at.
  createEffect(
    () => props.alerts,
    (alerts) => {
      const map = lifecycle.map();
      if (!map) return;
      const source = map.getSource<mapboxgl.GeoJSONSource>(SOURCE_SIGNALS);
      source?.setData(buildSignalData(alerts ?? []));
    },
  );

  // The live day's route and you-are-here dot: in place, never a refit.
  createEffect(
    () => ({ legs: props.routeLegs, dot: props.userDot }),
    ({ legs, dot }) => {
      const map = lifecycle.map();
      if (map) pushLive(map, legs, dot);
    },
  );

  createEffect(
    () => ({ padding: props.cameraPadding, key: props.fitKey, more: props.fitPoints }),
    ({ padding, key, more }) => {
      const map = lifecycle.map();
      // The room changed (a sheet moved), or what to frame did: show the same
      // pins in what is left, unless the user has taken the camera somewhere.
      if (map && (padding || key !== undefined) && follow && !follow.userMoved) {
        fitToData(map, fitted, mapContainer, padding, more);
      }
    },
  );

  // React to layer toggles.
  createEffect(
    () => ({ stops: opt.showStops(), routes: opt.showRoutes(), alerts: opt.showAlerts() }),
    (visible) => {
      const map = lifecycle.map();
      if (map) applyVisibility(map, visible);
    },
  );

  // React to external selection (list -> map).
  createEffect(
    () => props.selectedId,
    (sel) => {
      const map = lifecycle.map();
      if (!map || !map.getSource(SOURCE_POIS)) return;
      applySelection(sel);
    },
  );

  onCleanup(() => {
    if (updateTimer) clearTimeout(updateTimer);
    if (routeAnimFrame) cancelAnimationFrame(routeAnimFrame);
    cancelFlyThrough?.();
    popup?.remove();
    // The map instance itself is removed by useMapLifecycle.
  });

  return (
    <div class="relative w-full h-full min-h-[300px]">
      <div
        ref={mapContainer}
        role="application"
        aria-label="Itinerary map"
        class={`w-full h-full min-h-[300px] overflow-hidden ${props.fullBleed ? "" : "rounded-lg"}`}
      />
      <Show when={lifecycle.unavailable()}>
        <MapUnavailable
          reason={lifecycle.unavailable()}
          class={`absolute inset-0 ${props.fullBleed ? "rounded-none" : ""}`}
        />
      </Show>
    </div>
  );
};

/**
 * The default export every route lazy-loads. Wrapped here, once, so a Mapbox
 * failure is contained at all twelve call sites without each remembering to.
 */
const MapComponentGuarded = (props: MapComponentProps) => (
  <MapErrorBoundary>
    <MapComponent {...props} />
  </MapErrorBoundary>
);

export type { POI } from "./types";
export default MapComponentGuarded;
