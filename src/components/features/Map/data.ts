import type { Feature, FeatureCollection } from "geojson";
import { colorForMapDay } from "~/lib/theme-colors";
import { isValidPoi, toNum } from "./geo";
import type { MapRouteLeg, POI } from "./types";

/**
 * Lookup tables tying GeoJSON feature ids back to the POIs they came from.
 *
 * Owned by the component and passed in, rather than module state, so two maps
 * on the same page never share a selection index.
 */
export interface PoiIndex {
  /** name -> numeric feature id, so we can drive feature-state for selection. */
  featureIdByName: Map<string, number>;
  /** id -> numeric feature id, for callers that select by id (`selectBy="id"`). */
  featureIdById: Map<string, number>;
  /** numeric feature id -> POI, for click + selection lookups. */
  poiByFeatureId: Map<number, { poi: POI; index: number }>;
}

export const createPoiIndex = (): PoiIndex => ({
  featureIdByName: new Map(),
  featureIdById: new Map(),
  poiByFeatureId: new Map(),
});

export interface PoiData {
  points: FeatureCollection;
  routes: FeatureCollection;
  valid: POI[];
}

/** Build the FeatureCollections for points and per-day route lines. */
export const buildPoiData = (pois: POI[], index: PoiIndex): PoiData => {
  index.featureIdByName.clear();
  index.featureIdById.clear();
  index.poiByFeatureId.clear();

  const valid = pois.filter(isValidPoi);
  const pointFeatures: Feature[] = valid.map((poi, i) => {
    const fid = i + 1;
    index.featureIdByName.set(poi.name, fid);
    if (poi.id) index.featureIdById.set(poi.id, fid);
    index.poiByFeatureId.set(fid, { poi, index: i });
    return {
      type: "Feature",
      id: fid,
      properties: {
        name: poi.name,
        color: poi.color ?? colorForMapDay(poi.day),
        label: poi.label ?? String(poi.seq ?? i + 1),
      },
      geometry: { type: "Point", coordinates: [toNum(poi.longitude), toNum(poi.latitude)] },
    };
  });

  // Route lines: one LineString per day, following itinerary order so the
  // path reads as the planned sequence.
  //
  // A stop with no day is not on any route. These used to fall into day 0,
  // so the "More to explore" extras — nearby places that are deliberately
  // not part of the plan — were drawn as the tail of Day 1's walk.
  const byDay = new Map<number, [number, number][]>();
  valid.forEach((poi) => {
    if (typeof poi.day !== "number") return;
    const day = poi.day;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day)!.push([toNum(poi.longitude), toNum(poi.latitude)]);
  });
  const routeFeatures: Feature[] = [];
  byDay.forEach((coords, day) => {
    if (coords.length > 1) {
      routeFeatures.push({
        type: "Feature",
        properties: { color: colorForMapDay(day) },
        geometry: { type: "LineString", coordinates: coords },
      });
    }
  });

  return {
    points: { type: "FeatureCollection", features: pointFeatures },
    routes: { type: "FeatureCollection", features: routeFeatures },
    valid,
  };
};

/** The live day's route: one line per leg, each knowing whether it is dashed. */
export const buildRouteLegData = (legs: readonly MapRouteLeg[]): FeatureCollection => ({
  type: "FeatureCollection",
  features: legs
    .filter((leg) => leg.coordinates.length > 1)
    .map((leg): Feature => ({
      type: "Feature",
      properties: { dashed: leg.dashed, faint: leg.faint === true },
      geometry: { type: "LineString", coordinates: leg.coordinates },
    })),
});

/** The you-are-here dot; empty when there is no usable position. */
export const buildUserDotData = (
  at: { latitude: number; longitude: number } | null | undefined,
): FeatureCollection => {
  const usable =
    at &&
    Number.isFinite(at.latitude) &&
    Number.isFinite(at.longitude) &&
    !(at.latitude === 0 && at.longitude === 0);
  return {
    type: "FeatureCollection",
    features: usable
      ? [
          {
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: [at.longitude, at.latitude] },
          },
        ]
      : [],
  };
};
