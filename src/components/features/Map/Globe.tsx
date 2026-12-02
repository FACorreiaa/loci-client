import { Show, createEffect, createMemo, createSignal, untrack } from "solid-js";
import mapboxgl from "mapbox-gl";
import { useTheme } from "~/contexts/ThemeContext";
import { applyGlobeAtmosphere, clearGlobeAtmosphere, globeFitZoom } from "./atmosphere";
import {
  GLOBE_STYLE,
  IMAGE_PILL,
  LAYER_GLOBE_NODES,
  SOURCE_GLOBE_ARCS,
  SOURCE_GLOBE_NODES,
} from "./constants";
import { greatCircle, type LngLat } from "./geo";
import {
  buildArcData,
  buildNodeData,
  ensureGlobeLayers,
  type GlobePalette,
} from "./layers/globeLayers";
import { ensurePillImage } from "./layers/pillImage";
import { formatLegLabel, useArcPlayhead } from "./useArcPlayhead";
import { MapErrorBoundary, MapUnavailable } from "./MapErrorBoundary";
import { useMapLifecycle } from "./useMapLifecycle";

/** A place the traveller has been, ready to plot. */
export interface GlobeNode {
  id: string;
  label: string;
  lngLat: LngLat;
  /** Visit count. Drives node radius and label priority. */
  weight: number;
}

/** A real leg between two placed points. */
export interface GlobeLeg {
  id: string;
  fromName: string;
  toName: string;
  from: LngLat;
  to: LngLat;
  distanceKm: number;
  durationMins?: number;
  mode: string;
}

export interface GlobeComponentProps {
  nodes: GlobeNode[];
  legs: GlobeLeg[];
  /** Leg id to highlight and sweep. Undefined parks the scrubber. */
  selectedLegId?: string;
  onSelectNode?: (node: GlobeNode) => void;
  /** Reports camera centre so the coordinate readout can track it. */
  onMove?: (centre: { lng: number; lat: number }, zoom: number) => void;
  /** Hands the instance back for zoom/projection controls. */
  onReady?: (map: mapboxgl.Map) => void;
  projection?: "globe" | "mercator";
  /** Whole-planet framing. When false, fits to the plotted nodes. */
  fitWorld?: boolean;
}

// Re-hued from the retired forest palette onto coral and slate. Arcs and
// markers are the brand colour; nodes are its complement so a city dot is not
// mistaken for the leg passing through it. All measured against the globe's own
// ground rather than the page: the ocean is what these actually sit on.
const darkPalette: GlobePalette = {
  arc: "#F47B5E", // signal coral, the brand primary on dark
  node: "#7A9CC2", // holo blue — the cool partner, distinct from the arcs crossing it
  nodeStroke: "#11161D",
  pillFill: "#1A212B",
  pillStroke: "#2A3441",
  pillText: "#F7F2EA", // cream ink, 14.5:1 on the graphite pill
  marker: "#F8A67F", // the pin's peach top, so the marker leads the arc
};

const lightPalette: GlobePalette = {
  arc: "#B8452E", // deep coral, the light-mode primary
  node: "#3F6A93", // holo blue, light
  nodeStroke: "#FFFFFF",
  pillFill: "#FFFFFF",
  pillStroke: "#E4DACD",
  pillText: "#151B23", // 17.3:1 on the pill
  marker: "#AE3722", // 4.9:1 — the darkest of the three, so it reads first
};

const GlobeComponent = (props: GlobeComponentProps) => {
  // Accessors rather than `merge`: an explicit `undefined` from a caller must
  // still fall back to the default, and `merge` now lets it win.
  const projection = () => props.projection ?? "globe";
  const fitWorld = () => props.fitWorld ?? true;
  const theme = useTheme();
  let container: HTMLDivElement | undefined;
  const [ready, setReady] = createSignal(false);

  const palette = () => (theme.isDark() ? darkPalette : lightPalette);

  // Densify once per leg set, not per frame. greatCircle() is ~50 haversines
  // per leg and the result is what both the line layer and the scrubber read.
  const arcs = createMemo(() =>
    props.legs.map((leg) => ({
      leg,
      points: greatCircle(leg.from, leg.to),
    })),
  );

  const selectedArc = createMemo(() => {
    const id = props.selectedLegId;
    if (!id) return undefined;
    return arcs().find((a) => a.leg.id === id)?.points;
  });

  const selectedLabel = createMemo(() => {
    const id = props.selectedLegId;
    const leg = props.legs.find((l) => l.id === id);
    return leg ? formatLegLabel(leg.mode, leg.distanceKm, leg.durationMins) : "";
  });

  const ensureLayers = (map: mapboxgl.Map) => {
    const p = palette();
    ensurePillImage(map, IMAGE_PILL, p.pillFill, p.pillStroke);
    ensureGlobeLayers(map, p);
  };

  const pushData = (map: mapboxgl.Map, fit: boolean) => {
    const arcSource = map.getSource<mapboxgl.GeoJSONSource>(SOURCE_GLOBE_ARCS);
    const nodeSource = map.getSource<mapboxgl.GeoJSONSource>(SOURCE_GLOBE_NODES);
    if (!arcSource || !nodeSource) return;

    arcSource.setData(
      buildArcData(
        arcs().map(({ leg, points }) => ({
          points,
          properties: {
            legId: leg.id,
            fromName: leg.fromName,
            toName: leg.toName,
            distanceKm: leg.distanceKm,
          },
        })),
      ),
    );
    nodeSource.setData(buildNodeData(props.nodes));

    if (fit && !fitWorld() && props.nodes.length > 0) {
      try {
        const bounds = new mapboxgl.LngLatBounds();
        props.nodes.forEach((n) => bounds.extend(n.lngLat));
        map.fitBounds(bounds, { padding: 80, maxZoom: 6 });
      } catch {
        /* degenerate bounds (single node) — leave the camera alone */
      }
    }
  };

  const lifecycle = useMapLifecycle({
    container: () => container,
    sentinelSourceId: SOURCE_GLOBE_NODES,
    mapOptions: () => ({
      style: GLOBE_STYLE,
      center: [10, 25],
      zoom: container ? globeFitZoom(container) : 1.4,
      minZoom: 0.6,
      maxZoom: 16,
      pitch: 0,
      bearing: 0,
      projection: projection(),
      antialias: true,
      // Legally required for Mapbox tiles. Not optional.
      attributionControl: true,
    }),
    onCreated: (map) => {
      // The globe is an image of data, not a control surface, so it gets a
      // descriptive role. The page supplies the keyboard-navigable list.
      map.getContainer().setAttribute("aria-label", "Globe showing cities you have visited");
      // eslint-disable-next-line solid/reactivity -- a map event handler: it reads the current props when the event fires
      map.on("move", () => {
        const c = map.getCenter();
        props.onMove?.({ lng: c.lng, lat: c.lat }, map.getZoom());
      });
      // eslint-disable-next-line solid/reactivity -- a map event handler: it reads the current props when the event fires
      map.on("click", LAYER_GLOBE_NODES, (e) => {
        const cityId = e.features?.[0]?.properties?.cityId;
        const node = props.nodes.find((n) => n.id === cityId);
        if (node) props.onSelectNode?.(node);
      });
      map.on("mouseenter", LAYER_GLOBE_NODES, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", LAYER_GLOBE_NODES, () => (map.getCanvas().style.cursor = ""));
      props.onReady?.(map);
    },
    applyConfig: (map) => {
      if (projection() === "globe") applyGlobeAtmosphere(map, theme.isDark());
      else clearGlobeAtmosphere(map);
    },
    ensureLayers,
    onStyleReady: (map) => {
      pushData(map, true);
      setReady(true);
    },
    // Re-push without touching the camera: a style re-emit must not yank the
    // viewport out from under the user.
    onReattach: (map) => pushData(map, false),
  });

  // The effects below gate on `ready`, which is what makes them run again once
  // the map exists: it is created after the tree settles, later than their
  // first run. Each apply looks the map up itself.

  // Data changes.
  createEffect(
    () => ({ arcs: arcs(), nodes: props.nodes, ready: ready() }),
    ({ ready: isReady }) => {
      const map = lifecycle.map();
      if (!map || !isReady) return;
      pushData(map, false);
    },
  );

  // Projection toggle. The atmosphere must be torn down explicitly — space
  // colour and stars are no-ops in mercator, so leaving them makes the
  // background jump silently.
  //
  // Keyed on projection and readiness only. A theme change must not re-run
  // this: in mercator it would setPitch(0) and flatten a tilted map. The
  // colour-mode effect below re-applies the atmosphere on a theme change.
  createEffect(
    () => ({ projection: projection(), ready: ready() }),
    ({ projection: next, ready: isReady }) => {
      const map = lifecycle.map();
      if (!map || !isReady) return;
      map.setProjection(next);
      if (next === "globe") {
        // A one-off read for the initial atmosphere, not a dependency.
        applyGlobeAtmosphere(map, untrack(theme.isDark));
      } else {
        clearGlobeAtmosphere(map);
        map.setPitch(0);
      }
    },
  );

  // Colour mode. The pill is a raster image, so icon-color cannot tint it —
  // it has to be regenerated and the layers re-pointed at the new palette.
  createEffect(
    () => ({ projection: projection(), isDark: theme.isDark(), ready: ready() }),
    ({ projection: current, isDark, ready: isReady }) => {
      const map = lifecycle.map();
      if (!map || !isReady) return;
      const p = isDark ? darkPalette : lightPalette;
      ensurePillImage(map, IMAGE_PILL, p.pillFill, p.pillStroke);
      if (current === "globe") applyGlobeAtmosphere(map, isDark);
    },
  );

  useArcPlayhead({
    map: () => (ready() ? lifecycle.map() : undefined),
    arc: selectedArc,
    label: selectedLabel,
    active: () => Boolean(props.selectedLegId),
  });

  return (
    <div class="relative w-full h-full min-h-[320px]">
      <div
        ref={container}
        role="img"
        aria-label="Globe showing cities you have visited"
        class="w-full h-full min-h-[320px] overflow-hidden"
      />
      <Show when={lifecycle.unavailable()}>
        <MapUnavailable reason={lifecycle.unavailable()} class="absolute inset-0 rounded-none" />
      </Show>
    </div>
  );
};

/** Guarded default export; see Map.tsx for why the boundary lives here. */
const GlobeComponentGuarded = (props: Parameters<typeof GlobeComponent>[0]) => (
  <MapErrorBoundary>
    <GlobeComponent {...props} />
  </MapErrorBoundary>
);

export default GlobeComponentGuarded;
