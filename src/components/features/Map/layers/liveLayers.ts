import type mapboxgl from "mapbox-gl";
import {
  LAYER_CLUSTERS,
  LAYER_LIVE_ROUTE,
  LAYER_LIVE_ROUTE_CASING,
  LAYER_LIVE_ROUTE_DASHED,
  LAYER_USER_DOT,
  LAYER_USER_DOT_HALO,
  SLOT,
  SOURCE_LIVE_ROUTE,
  SOURCE_USER_DOT,
} from "../constants";

/** Holo: the design system's colour for routes and spatial data. */
export const LIVE_ROUTE_COLOR = "#3F6A93";
const USER_DOT_COLOR = "#2D7FD3";

const EMPTY = { type: "FeatureCollection" as const, features: [] };

/**
 * The live day's street route and the you-are-here dot. Idempotent like
 * `ensurePoiLayers`, and called after it: the route goes under the pins, the
 * dot on top of everything.
 */
export const ensureLiveLayers = (map: mapboxgl.Map) => {
  if (!map.getSource(SOURCE_LIVE_ROUTE)) {
    map.addSource(SOURCE_LIVE_ROUTE, { type: "geojson", data: EMPTY });
  }
  if (!map.getSource(SOURCE_USER_DOT)) {
    map.addSource(SOURCE_USER_DOT, { type: "geojson", data: EMPTY });
  }
  const under = map.getLayer(LAYER_CLUSTERS) ? LAYER_CLUSTERS : undefined;
  const line = { "line-join": "round", "line-cap": "round" } as const;

  if (!map.getLayer(LAYER_LIVE_ROUTE_CASING)) {
    map.addLayer(
      {
        id: LAYER_LIVE_ROUTE_CASING,
        type: "line",
        source: SOURCE_LIVE_ROUTE,
        slot: SLOT,
        filter: ["!", ["get", "dashed"]],
        layout: line,
        paint: {
          "line-color": "#ffffff",
          "line-width": ["case", ["get", "faint"], 5, 9],
          "line-opacity": ["case", ["get", "faint"], 0.6, 0.95],
        },
      },
      under,
    );
  }
  if (!map.getLayer(LAYER_LIVE_ROUTE)) {
    map.addLayer(
      {
        id: LAYER_LIVE_ROUTE,
        type: "line",
        source: SOURCE_LIVE_ROUTE,
        slot: SLOT,
        filter: ["!", ["get", "dashed"]],
        layout: line,
        // The leg to walk now is strong; the later ones step back.
        paint: {
          "line-color": LIVE_ROUTE_COLOR,
          "line-width": ["case", ["get", "faint"], 3, 6],
          "line-opacity": ["case", ["get", "faint"], 0.5, 1],
        },
      },
      under,
    );
  }
  if (!map.getLayer(LAYER_LIVE_ROUTE_DASHED)) {
    map.addLayer(
      {
        id: LAYER_LIVE_ROUTE_DASHED,
        type: "line",
        source: SOURCE_LIVE_ROUTE,
        slot: SLOT,
        filter: ["get", "dashed"],
        layout: { "line-join": "round", "line-cap": "butt" },
        paint: {
          "line-color": LIVE_ROUTE_COLOR,
          "line-width": ["case", ["get", "faint"], 3, 5],
          "line-opacity": ["case", ["get", "faint"], 0.5, 0.95],
          "line-dasharray": [1.2, 1.6],
        },
      },
      under,
    );
  }
  if (!map.getLayer(LAYER_USER_DOT_HALO)) {
    map.addLayer({
      id: LAYER_USER_DOT_HALO,
      type: "circle",
      source: SOURCE_USER_DOT,
      slot: SLOT,
      paint: { "circle-color": USER_DOT_COLOR, "circle-opacity": 0.18, "circle-radius": 18 },
    });
  }
  if (!map.getLayer(LAYER_USER_DOT)) {
    map.addLayer({
      id: LAYER_USER_DOT,
      type: "circle",
      source: SOURCE_USER_DOT,
      slot: SLOT,
      paint: {
        "circle-color": USER_DOT_COLOR,
        "circle-radius": 7,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 3,
      },
    });
  }
};
