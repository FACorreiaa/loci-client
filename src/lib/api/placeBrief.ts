// The place hero's data: one GetPlaceBrief call for the city, its weather and
// its photo, and GetPlaceHighlights for a few credited places in it. Which
// place is asked about is decided in lib/dashboard/place-source.ts.
import { createClient } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import {
  LocalContextService,
  GetPlaceBriefRequestSchema,
  GetPlaceHighlightsRequestSchema,
  PlaceCoordinatesSchema,
  type GetPlaceBriefRequest,
  type GetPlaceHighlightsRequest,
  type PlaceBrief,
  type PlaceHighlight as PlaceHighlightMsg,
} from "@buf/loci_loci-proto.bufbuild_es/loci/localcontext/localcontext_pb.js";
import { transport } from "../connect-transport";
import { useAppQuery } from "./authed-query";
import type { PlaceSource } from "../dashboard/place-source";

const client = createClient(LocalContextService, transport);

export interface PlaceCity {
  /** Empty when the place did not resolve to a known city. */
  id: string;
  name: string;
  countryCode: string;
  latitude: number;
  longitude: number;
  /** IANA zone; empty when unknown, and then no local time is shown. */
  timeZone: string;
}

export interface PlaceCurrent {
  tempC: number;
  feelsLikeC: number;
  condition: string;
  conditionCode: string;
  isDaylight: boolean;
}

export interface PlaceDay {
  /** Local midnight at the place, as an ISO instant. */
  date: string;
  highC: number;
  lowC: number;
  condition: string;
  conditionCode: string;
  /** 0..1 */
  precipProb: number;
}

export interface PlaceAttribution {
  serviceName: string;
  logoLightUrl: string;
  logoDarkUrl: string;
  legalUrl: string;
}

export interface PlacePhoto {
  blurredUrl: string;
  /** `#RRGGBB`, painted before the picture arrives. */
  dominantColor: string;
  width: number;
  height: number;
  author: string;
  licence: string;
  sourceUrl: string;
  modified: boolean;
}

export interface PlaceBriefData {
  city: PlaceCity;
  region: string;
  countryName: string;
  current?: PlaceCurrent;
  daily: PlaceDay[];
  attribution?: PlaceAttribution;
  photo?: PlacePhoto;
  estimated: boolean;
}

export interface PlaceHighlight {
  poiId: string;
  name: string;
  category: string;
  latitude: number;
  longitude: number;
  imageUrl: string;
  imageAuthor: string;
  imageLicence: string;
  imageSourceUrl: string;
}

const iso = (t?: Timestamp): string => (t ? timestampDate(t).toISOString() : "");

const HEX = /^#[0-9a-fA-F]{6}$/;

export const toPlaceBrief = (res: PlaceBrief): PlaceBriefData => ({
  city: {
    id: res.city?.id ?? "",
    name: res.city?.name || res.place?.locality || "",
    countryCode: res.city?.countryCode || res.place?.countryCode || "",
    latitude: res.city?.latitude ?? 0,
    longitude: res.city?.longitude ?? 0,
    timeZone: res.city?.timeZone ?? "",
  },
  region: res.place?.region ?? "",
  countryName: res.place?.countryName ?? "",
  current: res.current
    ? {
        tempC: res.current.tempC,
        feelsLikeC: res.current.feelsLikeC,
        condition: res.current.condition,
        conditionCode: res.current.conditionCode,
        isDaylight: res.current.isDaylight,
      }
    : undefined,
  daily: res.daily.map((d) => ({
    date: iso(d.date),
    highC: d.highC,
    lowC: d.lowC,
    condition: d.condition,
    conditionCode: d.conditionCode,
    precipProb: d.precipProb,
  })),
  attribution:
    res.attribution && res.attribution.serviceName
      ? {
          serviceName: res.attribution.serviceName,
          logoLightUrl: res.attribution.logoLightUrl,
          logoDarkUrl: res.attribution.logoDarkUrl,
          legalUrl: res.attribution.legalUrl,
        }
      : undefined,
  // A photo without its credit cannot be shown, and one without a picture is nothing.
  photo:
    res.photo && res.photo.blurredUrl && res.photo.author && res.photo.licence
      ? {
          blurredUrl: res.photo.blurredUrl,
          dominantColor: HEX.test(res.photo.dominantColor) ? res.photo.dominantColor : "",
          width: res.photo.width,
          height: res.photo.height,
          author: res.photo.author,
          licence: res.photo.licence,
          sourceUrl: res.photo.sourceUrl,
          modified: res.photo.modified,
        }
      : undefined,
  estimated: res.weatherIsEstimated,
});

export const toPlaceHighlight = (h: PlaceHighlightMsg): PlaceHighlight => ({
  poiId: h.poiId,
  name: h.name,
  category: h.category,
  latitude: h.latitude,
  longitude: h.longitude,
  imageUrl: h.imageUrl,
  imageAuthor: h.imageAuthor,
  imageLicence: h.imageLicence,
  imageSourceUrl: h.imageSourceUrl,
});

/** The device's zone, so the server can say "today" where the traveller is. */
export const deviceTimeZone = (): string | undefined => {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && tz.length <= 64 ? tz : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The request for a source. The caller has already checked what the contract
 * validates (a UUID city id, a two-letter country code), so a bad profile value
 * becomes a missing field here rather than a 400.
 */
export const placeBriefRequest = (
  src: Exclude<PlaceSource, { kind: "none" }>,
  tz: string | undefined = deviceTimeZone(),
): GetPlaceBriefRequest => {
  const where: GetPlaceBriefRequest["where"] =
    src.kind === "device"
      ? {
          case: "device",
          value: create(PlaceCoordinatesSchema, {
            latitude: src.latitude,
            longitude: src.longitude,
          }),
        }
      : src.cityId
        ? { case: "cityId", value: src.cityId }
        : { case: "cityName", value: src.cityName };
  return create(GetPlaceBriefRequestSchema, {
    where,
    deviceTimeZone: tz,
    countryCode: src.kind === "device" ? undefined : src.countryCode,
  });
};

/** One key per place, never per raw coordinate: the source already rounds. */
export const placeBriefKey = (src: PlaceSource) =>
  src.kind === "none"
    ? (["placeBrief", "none"] as const)
    : (["placeBrief", src.kind, src.key] as const);

/**
 * The brief for the dashboard's place. Disabled for the `none` tier. A failure,
 * `Unimplemented` included (the switch is off), leaves `data` undefined and the
 * dashboard keeps its old layout; the app-wide retry policy does not retry
 * `Unimplemented`.
 */
export const usePlaceBrief = (source: () => PlaceSource) =>
  useAppQuery(() => {
    const src = source();
    return {
      queryKey: placeBriefKey(src),
      enabled: src.kind !== "none",
      staleTime: 15 * 60 * 1000,
      // Moving from the trip city to the device keeps the last place on screen
      // until the new one answers, rather than collapsing the hero.
      keepPrevious: true,
      queryFn: async (): Promise<PlaceBriefData> => {
        if (src.kind === "none") throw new Error("no place to describe");
        return toPlaceBrief(await client.getPlaceBrief(placeBriefRequest(src)));
      },
    };
  });

export const HIGHLIGHTS_LIMIT = 8;

export const placeHighlightsRequest = (cityId: string): GetPlaceHighlightsRequest =>
  create(GetPlaceHighlightsRequestSchema, {
    where: { case: "cityId", value: cityId },
    limit: HIGHLIGHTS_LIMIT,
  });

/**
 * Highlights for the brief's city. Always by `city.id` from the brief: v1 has
 * no radius search, so a place without a resolved city has none to show.
 */
export const usePlaceHighlights = (cityId: () => string | undefined) =>
  useAppQuery(() => {
    const id = cityId() ?? "";
    return {
      queryKey: ["placeHighlights", id],
      enabled: id.length > 0,
      staleTime: 60 * 60 * 1000,
      queryFn: async (): Promise<PlaceHighlight[]> =>
        (await client.getPlaceHighlights(placeHighlightsRequest(id))).highlights.map(
          toPlaceHighlight,
        ),
    };
  });
