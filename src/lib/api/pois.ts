// POI queries and mutations (RPC). Favourites live in ./favorites.ts — there
// used to be a second, parallel implementation here on a different cache key.
import { createMemo, refresh } from "solid-js";
import { createClient } from "@connectrpc/connect";
import { POIService } from "@buf/loci_loci-proto.bufbuild_es/loci/poi/poi_pb.js";
import type { POIDetailedInfo as ProtoPOI } from "@buf/loci_loci-proto.bufbuild_es/loci/poi/poi_pb.js";
import { transport } from "../connect-transport";
import { queryKeys, read, type MaybeAccessor } from "./shared";
import type { POI } from "./types";
import { useAppQuery } from "./authed-query";
import { fromProtoTasteMatch } from "../taste/match";

const poiClient = createClient(POIService, transport);

function mapProtoPOI(poi: ProtoPOI): POI {
  return {
    id: poi.id,
    name: poi.name,
    category: poi.category,
    description: poi.description || poi.descriptionPoi,
    description_poi: poi.descriptionPoi,
    latitude: poi.latitude || 0,
    longitude: poi.longitude || 0,
    rating: poi.rating,
    tags: poi.tags,
    priority: poi.priority,
    address: poi.address,
    website: poi.website,
    phone_number: poi.phoneNumber,
    opening_hours: Object.keys(poi.openingHours).length ? JSON.stringify(poi.openingHours) : null,
    // Both were dropped here: images silently, and the credits are new. A URL
    // without its licence and author cannot legally be rendered, so they travel
    // together or not at all.
    images: poi.images ?? [],
    image_credits: (poi.imageCredits ?? []).map((img) => ({
      url: img.url,
      source: img.source,
      licence: img.licence,
      attribution: img.attribution,
      source_page_url: img.sourcePageUrl,
    })),
    price_level: poi.priceLevel,
    price_range: poi.priceRange,
    distance: poi.distance,
    city: poi.city,
    city_id: poi.cityId,
    llm_interaction_id: poi.llmInteractionId,
    taste_match: fromProtoTasteMatch(poi.tasteMatch),
  };
}

// ===============
// POI QUERIES - RPC
// ===============

export const usePOIDetails = (id: MaybeAccessor<string>) => {
  return useAppQuery(() => {
    const poiId = read(id);
    return {
      queryKey: queryKeys.poiDetails(poiId),
      queryFn: async (): Promise<POI | null> => {
        const response = await poiClient.getPOI({ poiId });
        return response.poi ? mapProtoPOI(response.poi) : null;
      },
      enabled: !!poiId,
      staleTime: 30 * 60 * 1000,
    };
  });
};

export interface NearbyParams {
  latitude?: number;
  longitude?: number;
  radiusKm?: number;
  /** Only places whose category is one of these, whatever its case. */
  categories?: string[];
}

/**
 * The SearchPOI request for "places near a point". It carries a location and
 * radius and no query: the server accepts an empty query when a location is
 * given (proto v5.32.0), so nothing here may fill query/cityName with "".
 * Null when there is no point to search around. 0 is a valid coordinate.
 */
export const nearbySearchRequest = (params?: NearbyParams) => {
  if (params?.latitude == null || params?.longitude == null) return null;
  return {
    latitude: params.latitude,
    longitude: params.longitude,
    radiusKm: params.radiusKm || 10,
    searchType: "hybrid",
    ...(params.categories?.length ? { searchTags: params.categories } : {}),
  };
};

/**
 * The places Loci has stored around a point, nearest first. A plain call
 * rather than a hook: it is asked for on a tap, for one stop at a time.
 * Nothing is generated for it, so the list is as long as what is stored.
 */
export const fetchNearbyPlaces = async (params: NearbyParams): Promise<POI[]> => {
  const request = nearbySearchRequest(params);
  if (!request) return [];
  const response = await poiClient.searchPOI(request);
  return response.pois.map(mapProtoPOI);
};

/**
 * The places around a point, as an async computation.
 *
 * Reading the accessor while the search is in flight suspends to the nearest
 * `<Loading>`, and a failed search goes to the nearest `<Errored>`; there is no
 * `.loading` or `.error` to check. `refetch` asks again.
 */
export const useNearbyPOIs = (params?: NearbyParams) => {
  const pois = createMemo(async (): Promise<POI[]> => {
    const request = nearbySearchRequest(params);
    if (!request) return [];
    const response = await poiClient.searchPOI(request);
    return response.pois.map(mapProtoPOI);
  });
  return [pois, { refetch: () => refresh(pois) }] as const;
};

export const useSearchPOIs = (query: string, filters?: any) => {
  return useAppQuery(() => ({
    queryKey: queryKeys.searchPois(query, filters),
    queryFn: async (): Promise<POI[]> => searchPOIs(query, filters),
    enabled: !!query,
    staleTime: 5 * 60 * 1000,
  }));
};

export const searchPOIs = async (query: string, filters?: any): Promise<POI[]> => {
  const response = await poiClient.searchPOI({
    query,
    cityName: filters?.cityName || filters?.city || "",
    latitude: filters?.latitude || 0,
    longitude: filters?.longitude || 0,
    radiusKm: filters?.radiusKm,
    searchType: filters?.searchType || "semantic",
  });
  return response.pois.map(mapProtoPOI);
};
