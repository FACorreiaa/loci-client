import type { GlobeLeg, GlobeNode } from "~/components/features/Map/Globe";
import type { Trip } from "~/lib/api/trips";

/** The cities `trips` pass through, one node each. */
export const globeNodes = (trips: readonly Trip[]): GlobeNode[] => {
  // Merge by name so a city visited on several days is one node with a
  // weight, not several stacked dots.
  const byKey = new Map<string, GlobeNode>();
  for (const trip of trips) {
    for (const day of trip.days) {
      const name = day.cityName || trip.cityName;
      if (!name || day.cityLat == null || day.cityLon == null) continue;
      const key = name.trim().toLowerCase();
      const existing = byKey.get(key);
      if (existing) {
        existing.weight += 1;
      } else {
        byKey.set(key, {
          id: day.cityId || key,
          label: name,
          lngLat: [day.cityLon, day.cityLat],
          weight: 1,
        });
      }
    }
  }
  return [...byKey.values()];
};

/** The journeys between them that have both ends on record. */
export const globeLegs = (trips: readonly Trip[]): GlobeLeg[] => {
  const out: GlobeLeg[] = [];
  for (const trip of trips) {
    for (const leg of trip.legs ?? []) {
      // A leg missing any endpoint cannot be drawn honestly — straightening
      // it onto a city centroid would invent a route.
      if (leg.fromLat == null || leg.fromLon == null || leg.toLat == null || leg.toLon == null) {
        continue;
      }
      out.push({
        id: leg.id || `${trip.id}-${leg.afterDay}`,
        fromName: leg.fromName,
        toName: leg.toName,
        from: [leg.fromLon, leg.fromLat],
        to: [leg.toLon, leg.toLat],
        distanceKm: leg.distanceKm,
        durationMins: leg.durationMins,
        mode: leg.mode ?? "",
      });
    }
  }
  return out;
};

/** Whether a globe of `trips` would show anything. Leave its section out when not. */
export const hasGlobeGeometry = (trips: readonly Trip[]): boolean =>
  globeNodes(trips).length > 0 || globeLegs(trips).length > 0;
