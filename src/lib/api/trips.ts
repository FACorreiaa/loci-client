// Trip (editable day-by-day itinerary) queries + mutations over TripService.
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/solid-query";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { timestampDate, timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  TripService,
  TripDraftSchema,
  TripConstraintSchema,
  SaveTripRequestSchema,
  GetTripRequestSchema,
  ListTripsRequestSchema,
  ShareTripRequestSchema,
  SetTripVisibilityRequestSchema,
  GetSharedTripRequestSchema,
  GetFriendTripRequestSchema,
  ListFriendTripsRequestSchema,
  ListUserTripsRequestSchema,
  CopyTripRequestSchema,
  TripVisibility as ProtoTripVisibility,
  ReorderStopsRequestSchema,
  AddStopRequestSchema,
  RemoveStopRequestSchema,
  ReplaceStopRequestSchema,
  MoveStopRequestSchema,
  GetTripForSessionRequestSchema,
  RenameStopRequestSchema,
  EditStopDurationRequestSchema,
  SetConstraintRequestSchema,
  ExportTripRequestSchema,
  ExportFormat,
  TripPace,
  TripStopSchema,
  SetTripKeptRequestSchema,
  RenameTripRequestSchema,
  DeleteTripRequestSchema,
  RestoreDeletedTripRequestSchema,
  AddDayRequestSchema,
  RemoveDayRequestSchema,
  SetStopNoteRequestSchema,
  ListTripVersionsRequestSchema,
  RestoreTripVersionRequestSchema,
  TripListFilter,
  type TripDraft as ProtoTripDraft,
  type TripConstraint as ProtoTripConstraint,
  FlightCabin,
  type TripStay as ProtoTripStay,
  type TripFlight as ProtoTripFlight,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import {
  TripRole as ProtoTripRole,
  type TripMember as ProtoTripMember,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/members_pb.js";
import { PaginationRequestSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/common/common_pb.js";
import { transport } from "../connect-transport";
import { cacheTripOffline, getCachedTrip, removeCachedTrip } from "../trip-offline-cache";
import { detachTripFromDeviceCopies } from "../itinerary-offline-store";
import { noteTripTrackingUnimplemented } from "./trip-capability-state";
import {
  fromProtoRecommendationTrace,
  recordRecommendationEvents,
  toProtoRecommendationTrace,
  type RecommendationTrace,
} from "./recommendations";
import { stopCheckFromWire, type StopCheck } from "../stop-check";
import { useAppQuery } from "./authed-query";
import { capture } from "../analytics";
import { mapPublicUser, type PublicUser } from "./social";
import { stopMarkOf } from "./gamification";
import { planApi, type FlightSearch } from "./trip-plan";

const tripClient = createClient(TripService, transport);

// ---- client-facing types ----

export type { TripPace };

export interface TripStop {
  id: string;
  poiId: string;
  orderIndex: number;
  name: string;
  startMinute?: number;
  durationMinutes?: number;
  /** The AI's "why this stop" text. The traveller's own words are `userNote`. */
  notes: string;
  /** The traveller's own note on the stop (up to 2000 characters). */
  userNote?: string;
  bookingUrl?: string;
  recommendationTrace?: RecommendationTrace;
  /** Read side only: how the traveller marked it (GamificationService.MarkStop). */
  mark?: "open" | "done" | "skipped";
  /**
   * Read side only: Best order leaves it where it is. Only SetStopLocked
   * changes it; a whole-trip save never does.
   */
  locked?: boolean;
  /** Read side only: when the tick was made (ISO). Absent while the stop is open. */
  statusAt?: string;
  /** Read side only: the tick came from the traveller's history (`true` or absent). */
  fromHistory?: boolean;
  /**
   * Where the stop is. The server fills these from the place behind `poiId`;
   * a stop with no place (pasted from a map link) carries its own, and those
   * are sent back on save so the pin is kept.
   */
  latitude?: number;
  longitude?: number;
  address?: string;
  /** Read side only: what the server knows about the place behind `poiId`. */
  place?: TripStopPlace;
  /** Read side only: the place's picture, with the credit it must be shown with. */
  image?: TripStopImage;
  /**
   * Read side only: what a real map says about the place. Absent until the
   * server has looked it up; show no stamp then.
   */
  check?: StopCheck;
}

export interface TripStopPlace {
  category?: string;
  description?: string;
  rating?: number;
}

export interface TripStopImage {
  url: string;
  source?: string;
  licence: string;
  attribution: string;
  sourcePageUrl?: string;
}

export interface TripDay {
  id: string;
  dayNumber: number;
  date?: string; // ISO
  stops: TripStop[];
  /** Which city this day is spent in. Empty means the trip's primary city. */
  cityName?: string;
  cityId?: string;
  cityLat?: number;
  cityLon?: number;
  /** True when the day includes a move between cities. */
  travelDay?: boolean;
  /** Read side only: when the traveller finished the day. */
  completedAt?: string;
}

/** Travel between two consecutive cities on a multi-city trip. */
export interface TripLeg {
  id?: string;
  fromName: string;
  toName: string;
  fromLat?: number;
  fromLon?: number;
  toLat?: number;
  toLon?: number;
  distanceKm: number;
  durationMins: number;
  /** The day at whose end this leg happens; 0 is the outbound leg from home. */
  afterDay: number;
  mode?: string;
  bookingUrl?: string;
}

export type FlightCabinName = "economy" | "premium_economy" | "business" | "first";

/** Where the traveller sleeps in one city (TripService.SetStay). */
export interface TripStay {
  cityName: string;
  poiId?: string;
  name: string;
  starRating?: string;
  checkIn?: string;
  checkOut?: string;
  bookingUrl?: string;
  /** Where the stay is, when the server knows; without it there is no transport section. */
  latitude?: number;
  longitude?: number;
  address?: string;
  /** What the traveller said they would pay, in their words. Never a quoted rate. */
  priceNote?: string;
}

export interface FlightPlace {
  name: string;
  iata?: string;
}

/** A prefilled search on a site that sells the ticket. Server-built. */
export interface FlightLink {
  provider: string;
  label: string;
  url: string;
  /** The URL carries an affiliate tag: render it rel="sponsored". */
  sponsored?: boolean;
}

/** A flight the traveller chose. Loci never quotes a fare. */
export interface TripFlight {
  id: string;
  origin: FlightPlace;
  destination: FlightPlace;
  departDate: string;
  returnDate?: string;
  passengers: number;
  cabin?: FlightCabinName;
  links: FlightLink[];
  carrier?: string;
  flightNo?: string;
  priceText?: string;
  notes?: string;
}

/** One city of a multi-city trip. */
export interface TripCity {
  cityName: string;
  cityId?: string;
  /** The chat session this city's places were generated in. */
  sessionId?: string;
  nights: number;
  orderIndex: number;
}

export interface TripConstraint {
  budgetLevel?: number;
  pace: TripPace;
  mobility?: string;
  interests: string[];
  dayStartMinute?: number;
  dayEndMinute?: number;
}

export interface Trip {
  id: string;
  userId: string;
  cityId?: string;
  cityName: string;
  title: string;
  constraints: TripConstraint;
  days: TripDay[];
  /** Travel between cities. Empty for a single-city trip. */
  legs?: TripLeg[];
  /** A multi-city trip's cities in visiting order, each with its chat session. */
  cities?: TripCity[];
  version: bigint;
  sourceSessionId?: string;
  createdAt: string;
  updatedAt: string;
  /** When the trip was kept. The server owns it; undefined means a draft. */
  savedAt?: string;
  /** Read side only: when the trip was finished (ISO). Absent while unfinished. */
  finishedAt?: string;
  /** Read side only: how many visits the leftovers walk made. Absent when 0. */
  walkVisits?: number;
  /** Who besides the owner may open it. Absent on trips built locally (private). */
  visibility?: TripVisibility;
  /** Owner reads only, once shared by link. */
  shareCode?: string;
  /** Set when someone other than the owner reads the trip. */
  owner?: PublicUser;
  copiedFromTripId?: string;
  /** The trip's plan (dates, stays, flights). SaveTrip never writes these. */
  startDate?: string;
  endDate?: string;
  stays: TripStay[];
  flights: TripFlight[];
  /** The caller's role: `owner` on their own trips, a member role on trips they joined. */
  viewerRole?: TripRole;
  /** The owner, then the members. Empty until someone joins. */
  members?: TripMember[];
  /** The owner lets co-planners apply suggestions, not only make them. */
  coPlannersMayApply?: boolean;
}

/**
 * Planning together: `co_planner` suggests changes for the owner to apply,
 * `viewer` only reads.
 */
export type TripRole = "owner" | "co_planner" | "viewer";

export interface TripMember {
  user: PublicUser;
  role: TripRole;
  joinedAt?: string;
}

export const roleFromProto = (r: ProtoTripRole): TripRole | undefined => {
  switch (r) {
    case ProtoTripRole.OWNER:
      return "owner";
    case ProtoTripRole.CO_PLANNER:
      return "co_planner";
    case ProtoTripRole.VIEWER:
      return "viewer";
    default:
      return undefined;
  }
};

export const roleToProto = (r: Exclude<TripRole, "owner">): ProtoTripRole =>
  r === "viewer" ? ProtoTripRole.VIEWER : ProtoTripRole.CO_PLANNER;

export const mapTripMember = (m: ProtoTripMember): TripMember | undefined => {
  const user = mapPublicUser(m.user);
  const role = roleFromProto(m.role);
  if (!user || !role) return undefined;
  return { user, role, joinedAt: m.joinedAt ? timestampDate(m.joinedAt).toISOString() : undefined };
};

/**
 * Who besides the owner may open a trip. `link` is anyone holding the link,
 * listed nowhere; `public` is also listed on the owner's profile.
 */
export type TripVisibility = "private" | "friends" | "link" | "public";

export const visibilityFromProto = (v: ProtoTripVisibility): TripVisibility => {
  switch (v) {
    case ProtoTripVisibility.FRIENDS:
      return "friends";
    case ProtoTripVisibility.LINK:
      return "link";
    case ProtoTripVisibility.PUBLIC:
      return "public";
    default:
      return "private";
  }
};

export const visibilityToProto = (v: TripVisibility): ProtoTripVisibility =>
  ({
    private: ProtoTripVisibility.PRIVATE,
    friends: ProtoTripVisibility.FRIENDS,
    link: ProtoTripVisibility.LINK,
    public: ProtoTripVisibility.PUBLIC,
  })[v];

// ---- mappers ----

const mapConstraint = (c?: ProtoTripConstraint): TripConstraint => ({
  budgetLevel: c?.budgetLevel,
  pace: c?.pace ?? TripPace.UNSPECIFIED,
  mobility: c?.mobility,
  interests: c?.interests ?? [],
  dayStartMinute: c?.dayStartMinute,
  dayEndMinute: c?.dayEndMinute,
});

const CABIN_NAMES: Record<number, FlightCabinName | undefined> = {
  [FlightCabin.ECONOMY]: "economy",
  [FlightCabin.PREMIUM_ECONOMY]: "premium_economy",
  [FlightCabin.BUSINESS]: "business",
  [FlightCabin.FIRST]: "first",
};

export const mapStay = (s: ProtoTripStay): TripStay => ({
  cityName: s.cityName,
  poiId: s.poiId || undefined,
  name: s.name,
  starRating: s.starRating || undefined,
  checkIn: s.checkIn || undefined,
  checkOut: s.checkOut || undefined,
  bookingUrl: s.bookingUrl || undefined,
  latitude: s.latitude,
  longitude: s.longitude,
  address: s.address || undefined,
  priceNote: s.priceNote || undefined,
});

export const mapFlight = (f: ProtoTripFlight): TripFlight => ({
  id: f.id,
  origin: { name: f.origin?.name ?? "", iata: f.origin?.iata || undefined },
  destination: { name: f.destination?.name ?? "", iata: f.destination?.iata || undefined },
  departDate: f.departDate,
  returnDate: f.returnDate || undefined,
  passengers: f.passengers,
  cabin: CABIN_NAMES[f.cabin],
  links: f.links.map((l) => ({
    provider: l.provider,
    label: l.label,
    url: l.url,
    sponsored: l.sponsored,
  })),
  carrier: f.carrier || undefined,
  flightNo: f.flightNo || undefined,
  priceText: f.priceText || undefined,
  notes: f.notes || undefined,
});

export const mapTrip = (p: ProtoTripDraft): Trip => ({
  id: p.id,
  visibility: visibilityFromProto(p.visibility),
  shareCode: p.shareCode || undefined,
  owner: mapPublicUser(p.owner),
  copiedFromTripId: p.copiedFromTripId || undefined,
  startDate: p.startDate || undefined,
  endDate: p.endDate || undefined,
  stays: (p.stays ?? []).map(mapStay),
  flights: (p.flights ?? []).map(mapFlight),
  viewerRole: roleFromProto(p.viewerRole),
  members: (p.members ?? []).map(mapTripMember).filter((m): m is TripMember => !!m),
  coPlannersMayApply: p.coPlannersMayApply,
  userId: p.userId,
  cityId: p.cityId,
  cityName: p.cityName,
  title: p.title,
  constraints: mapConstraint(p.constraints),
  version: p.version,
  sourceSessionId: p.sourceSessionId,
  createdAt: p.createdAt ? timestampDate(p.createdAt).toISOString() : new Date().toISOString(),
  updatedAt: p.updatedAt ? timestampDate(p.updatedAt).toISOString() : new Date().toISOString(),
  savedAt: p.savedAt ? timestampDate(p.savedAt).toISOString() : undefined,
  finishedAt: p.finishedAt ? timestampDate(p.finishedAt).toISOString() : undefined,
  walkVisits: p.walkVisits || undefined,
  legs: (p.legs ?? []).map((l) => ({
    id: l.id,
    fromName: l.fromName,
    toName: l.toName,
    fromLat: l.fromLat,
    fromLon: l.fromLon,
    toLat: l.toLat,
    toLon: l.toLon,
    distanceKm: l.distanceKm,
    durationMins: l.durationMins,
    afterDay: l.afterDay,
    mode: l.mode,
    bookingUrl: l.bookingUrl,
  })),
  cities: (p.cities ?? []).map((c) => ({
    cityName: c.cityName,
    cityId: c.cityId || undefined,
    sessionId: c.sessionId || undefined,
    nights: c.nights,
    orderIndex: c.orderIndex,
  })),
  days: (p.days ?? []).map((d) => ({
    id: d.id,
    dayNumber: d.dayNumber,
    date: d.date ? timestampDate(d.date).toISOString() : undefined,
    cityName: d.cityName,
    cityId: d.cityId,
    cityLat: d.cityLat,
    cityLon: d.cityLon,
    travelDay: d.travelDay,
    completedAt: d.completedAt ? timestampDate(d.completedAt).toISOString() : undefined,
    stops: (d.stops ?? []).map((s) => ({
      id: s.id,
      poiId: s.poiId,
      orderIndex: s.orderIndex,
      name: s.name,
      startMinute: s.startMinute,
      durationMinutes: s.durationMinutes,
      notes: s.notes,
      userNote: s.userNote || undefined,
      bookingUrl: s.bookingUrl,
      recommendationTrace: fromProtoRecommendationTrace(s.recommendationTrace),
      mark: stopMarkOf(s.status),
      locked: s.locked || undefined,
      statusAt: s.statusAt ? timestampDate(s.statusAt).toISOString() : undefined,
      fromHistory: s.fromHistory || undefined,
      check: stopCheckFromWire(s.check),
      ...stopPin(s),
      place: s.poi
        ? {
            category: s.poi.category || undefined,
            description: s.poi.descriptionPoi || s.poi.description || undefined,
            rating: s.poi.rating > 0 ? s.poi.rating : undefined,
          }
        : undefined,
      image: s.image?.url
        ? {
            url: s.image.url,
            source: s.image.source || undefined,
            licence: s.image.licence,
            attribution: s.image.attribution,
            sourcePageUrl: s.image.sourcePageUrl || undefined,
          }
        : undefined,
    })),
  })),
});

/**
 * A stop's position and address as the server sent them. The server puts the
 * place's position on the stop itself; a server from before that only sent it
 * inside `poi`, so that is the fallback. 0,0 is "no position", never a pin.
 */
const stopPin = (s: {
  latitude?: number;
  longitude?: number;
  address?: string;
  poi?: { latitude?: number; longitude?: number; address: string };
}): Pick<TripStop, "latitude" | "longitude" | "address"> => {
  const lat = s.latitude ?? s.poi?.latitude;
  const lon = s.longitude ?? s.poi?.longitude;
  const placed = typeof lat === "number" && typeof lon === "number" && (lat !== 0 || lon !== 0);
  return {
    latitude: placed ? lat : undefined,
    longitude: placed ? lon : undefined,
    address: s.address || s.poi?.address || undefined,
  };
};

// Build the proto TripDraft for a save. Server-owned fields (ids, timestamps,
// user_id) are filled with placeholders to satisfy validation; the server
// assigns the real values (new day/stop ids are generated on insert).
export const toProtoStop = (s: TripStop) =>
  create(TripStopSchema, {
    id: s.id || crypto.randomUUID(),
    poiId: s.poiId,
    orderIndex: s.orderIndex,
    name: s.name || "Stop",
    startMinute: s.startMinute,
    durationMinutes: s.durationMinutes,
    notes: s.notes,
    userNote: s.userNote,
    bookingUrl: s.bookingUrl,
    recommendationTrace: toProtoRecommendationTrace(s.recommendationTrace),
    // A pin is a pair; the server drops half of one.
    latitude: typeof s.longitude === "number" ? s.latitude : undefined,
    longitude: typeof s.latitude === "number" ? s.longitude : undefined,
    address: s.address || undefined,
  });

export const toProtoTrip = (t: Trip) =>
  create(TripDraftSchema, {
    id: t.id || "",
    userId: t.userId || "self",
    cityId: t.cityId,
    cityName: t.cityName,
    title: t.title || "Untitled Trip",
    version: t.version ?? 0n,
    sourceSessionId: t.sourceSessionId,
    createdAt: timestampFromDate(new Date()),
    updatedAt: timestampFromDate(new Date()),
    constraints: create(TripConstraintSchema, {
      budgetLevel: t.constraints.budgetLevel,
      pace: t.constraints.pace,
      mobility: t.constraints.mobility,
      interests: t.constraints.interests,
      dayStartMinute: t.constraints.dayStartMinute,
      dayEndMinute: t.constraints.dayEndMinute,
    }),
    days: t.days.map((d) => ({
      id: d.id || crypto.randomUUID(),
      dayNumber: d.dayNumber,
      date: d.date ? timestampFromDate(new Date(d.date)) : undefined,
      stops: d.stops.map(toProtoStop),
      // Multi-city: which city this day belongs to. Omitted for single-city
      // trips, where the server falls back to the trip's primary city.
      cityName: d.cityName ?? "",
      cityId: d.cityId || undefined,
      cityLat: d.cityLat,
      cityLon: d.cityLon,
      travelDay: d.travelDay ?? false,
    })),
    legs: (t.legs ?? []).map((l) => ({
      id: l.id || "",
      fromName: l.fromName,
      toName: l.toName,
      fromLat: l.fromLat ?? 0,
      fromLon: l.fromLon ?? 0,
      toLat: l.toLat ?? 0,
      toLon: l.toLon ?? 0,
      distanceKm: l.distanceKm,
      durationMins: l.durationMins,
      afterDay: l.afterDay,
      mode: l.mode || "drive",
      bookingUrl: l.bookingUrl,
    })),
    // The server replaces a trip's cities on every save: leaving them out
    // would erase a multi-city trip's link to each city's results.
    cities: (t.cities ?? []).map((c) => ({
      cityName: c.cityName,
      cityId: c.cityId ?? "",
      sessionId: c.sessionId ?? "",
      nights: c.nights,
      orderIndex: c.orderIndex,
    })),
  });

// ---- query keys ----
/** Which trips a list shows: kept ones, drafts, or the recently deleted. */
export type TripFilter = "kept" | "drafts" | "deleted";

export const tripKeys = {
  all: ["trips"] as const,
  list: () => ["trips", "list"] as const,
  listWithMember: () => ["trips", "list", "with-member"] as const,
  listFiltered: (filter: TripFilter, includeMember: boolean) =>
    ["trips", "list", "filter", filter, includeMember ? "with-member" : "own"] as const,
  versions: (id: string) => ["trips", "versions", id] as const,
  detail: (id: string) => ["trips", "detail", id] as const,
  progress: (id: string) => ["trips", "progress", id] as const,
  shared: (code: string) => ["trips", "shared", code] as const,
  friendFeed: () => ["trips", "friends", "feed"] as const,
  friendTrip: (id: string) => ["trips", "friends", "trip", id] as const,
  byUser: (userId: string) => ["trips", "user", userId] as const,
};

// ---- queries ----

const PROTO_LIST_FILTER: Record<TripFilter, TripListFilter> = {
  kept: TripListFilter.KEPT,
  drafts: TripListFilter.DRAFTS,
  deleted: TripListFilter.DELETED,
};

/** The ListTrips request for a list: no filter asks for every non-deleted trip. */
export const listTripsRequest = (opts: { includeMember?: boolean; filter?: TripFilter } = {}) =>
  create(ListTripsRequestSchema, {
    pagination: create(PaginationRequestSchema, { page: 1, pageSize: 50 }),
    includeMember: opts.includeMember ?? false,
    filter: opts.filter ? PROTO_LIST_FILTER[opts.filter] : TripListFilter.UNSPECIFIED,
  });

/**
 * The caller's trips. `includeMember` mixes in the trips they joined, each
 * with `owner` and `viewerRole` set; pickers that only make sense for your
 * own trips leave it off. `filter` narrows to kept trips, drafts or deleted
 * ones (a server without trip tracking ignores it); `enabled` holds the
 * query back, for a caller that must wait for the capability probe.
 */
export const useTrips = (
  opts: { includeMember?: boolean; filter?: TripFilter; enabled?: () => boolean } = {},
) =>
  useAppQuery(() => ({
    queryKey: opts.filter
      ? tripKeys.listFiltered(opts.filter, opts.includeMember ?? false)
      : opts.includeMember
        ? tripKeys.listWithMember()
        : tripKeys.list(),
    enabled: opts.enabled?.() ?? true,
    queryFn: async () => {
      const res = await tripClient.listTrips(listTripsRequest(opts));
      return res.trips.map(mapTrip);
    },
  }));

/** One trip, outside a query: the itinerary page's multi-city reopen. */
export async function fetchTrip(id: string): Promise<Trip> {
  const res = await tripClient.getTrip(create(GetTripRequestSchema, { tripId: id }));
  return mapTrip(res);
}

/**
 * The caller's trip built from a chat session, or null when there is none:
 * signed out, a session from before trips were saved, or a server that does
 * not know the call yet. The itinerary page opens by session and edits by trip.
 */
export async function fetchTripForSession(sessionId: string): Promise<Trip | null> {
  try {
    const res = await tripClient.getTripForSession(
      create(GetTripForSessionRequestSchema, { sessionId }),
    );
    return mapTrip(res);
  } catch (err) {
    if (
      err instanceof ConnectError &&
      [Code.NotFound, Code.Unimplemented, Code.Unauthenticated, Code.InvalidArgument].includes(
        err.code,
      )
    ) {
      return null;
    }
    throw err;
  }
}

/** True when a trip edit was refused because the trip changed underneath it. */
export const isTripConflict = (err: unknown) =>
  err instanceof ConnectError && err.code === Code.FailedPrecondition;

/**
 * The stop edits as plain calls, for a caller that holds the trip itself
 * rather than a query: the itinerary page. Each returns the trip as saved.
 * The hooks below make the same calls for `/trips/:id`.
 */
export const tripEdits = {
  /** Adds a stop to a day: after `afterStopId` when given, else at the end. */
  add: async (i: {
    tripId: string;
    dayId: string;
    stop: TripStop;
    baseVersion: bigint;
    afterStopId?: string;
  }) =>
    mapTrip(
      await tripClient.addStop(
        create(AddStopRequestSchema, {
          tripId: i.tripId,
          dayId: i.dayId,
          stop: toProtoStop(i.stop),
          baseVersion: i.baseVersion,
          afterStopId: i.afterStopId,
        }),
      ),
    ),
  remove: async (i: { tripId: string; stopId: string; baseVersion: bigint }) =>
    mapTrip(await tripClient.removeStop(create(RemoveStopRequestSchema, i))),
  reorder: async (i: {
    tripId: string;
    dayId: string;
    orderedStopIds: string[];
    baseVersion: bigint;
  }) => mapTrip(await tripClient.reorderStops(create(ReorderStopsRequestSchema, i))),
  /** Moves a stop to a position on any day of the trip. */
  move: async (i: {
    tripId: string;
    stopId: string;
    toDayId: string;
    toIndex: number;
    baseVersion: bigint;
  }) => mapTrip(await tripClient.moveStop(create(MoveStopRequestSchema, i))),
};

/**
 * Which copy of a trip to keep. A trip's version only ever goes up, so a
 * lower one is an answer that was overtaken on its way here (a slow read
 * arriving after a save) and must not replace what the page already shows.
 * An equal version is taken: a tick or a link setting changes the trip
 * without moving its version.
 */
export const newerTrip = (held: Trip | undefined, incoming: Trip): Trip =>
  held && held.id === incoming.id && held.version > incoming.version ? held : incoming;

/** Writes a trip into the cache unless a newer one is there; answers with the one kept. */
const storeTrip = (qc: QueryClient, trip: Trip): Trip => {
  const key = tripKeys.detail(trip.id);
  const kept = newerTrip(qc.getQueryData<Trip>(key), trip);
  if (kept === trip) qc.setQueryData(key, trip);
  return kept;
};

/** GetTrip for the trip page: the server's answer, unless the page already holds a newer one. */
export const readTrip = async (qc: QueryClient, tripId: string): Promise<Trip> => {
  const res = await tripClient.getTrip(create(GetTripRequestSchema, { tripId }));
  const trip = newerTrip(qc.getQueryData<Trip>(tripKeys.detail(tripId)), mapTrip(res));
  cacheTripOffline(trip);
  return trip;
};

export const useTrip = (id: () => string | undefined) => {
  const qc = useQueryClient();
  return useAppQuery(() => ({
    queryKey: tripKeys.detail(id() ?? ""),
    enabled: !!id(),
    queryFn: () => readTrip(qc, id()!),
    // Serve last cached copy while offline / before network returns.
    placeholderData: () => getCachedTrip(id() ?? ""),
    networkMode: "offlineFirst",
  }));
};

// ---- mutations ----

export const useSaveTrip = () => {
  const qc = useQueryClient();
  return useMutation(() => ({
    mutationFn: async (input: { trip: Trip; baseVersion: bigint }) => {
      const res = await tripClient.saveTrip(
        create(SaveTripRequestSchema, {
          trip: toProtoTrip(input.trip),
          baseVersion: input.baseVersion,
        }),
      );
      return mapTrip(res);
    },
    onSuccess: (t) => {
      capture("trip_saved", {
        day_count: t.days.length,
        stop_count: t.days.reduce((count, day) => count + day.stops.length, 0),
      });
      void qc.invalidateQueries({ queryKey: tripKeys.list() });
      storeTrip(qc, t);
    },
  }));
};

/**
 * Cache a trip a mutation returned. The server keeps a draft on any edit, so
 * when `savedAt` moved the lists (My trips, Saved) are stale too.
 */
const settleTrip = (qc: QueryClient, t: Trip) => {
  const before = qc.getQueryData<Trip>(tripKeys.detail(t.id));
  storeTrip(qc, t);
  if (before?.savedAt !== t.savedAt) void qc.invalidateQueries({ queryKey: tripKeys.list() });
};

// Each fine-grained mutation returns the updated trip (bumped version).
const tripMutation = <TInput>(
  fn: (input: TInput) => Promise<Trip>,
  afterSuccess?: (trip: Trip, input: TInput) => void,
  opts: { tracking?: boolean } = {},
) => {
  const qc = useQueryClient();
  return useMutation(() => ({
    mutationFn: fn,
    onSuccess: (t: Trip, input: TInput) => {
      settleTrip(qc, t);
      afterSuccess?.(t, input);
    },
    // An Unimplemented answer means the server lost trip tracking: say so now.
    onError: (err: unknown) => {
      if (opts.tracking) noteTripTrackingUnimplemented(qc, err);
    },
  }));
};

const detailMutation = <TInput>(
  fn: (input: TInput) => Promise<ProtoTripDraft>,
  afterSuccess?: (trip: Trip, input: TInput) => void,
) => tripMutation(async (input: TInput) => mapTrip(await fn(input)), afterSuccess);

export const useReorderStops = () =>
  detailMutation(
    (i: { tripId: string; dayId: string; orderedStopIds: string[]; baseVersion: bigint }) =>
      tripClient.reorderStops(create(ReorderStopsRequestSchema, i)),
  );

export const useRenameStop = () =>
  detailMutation((i: { tripId: string; stopId: string; name: string; baseVersion: bigint }) =>
    tripClient.renameStop(create(RenameStopRequestSchema, i)),
  );

export const useEditStopDuration = () =>
  detailMutation(
    (i: {
      tripId: string;
      stopId: string;
      startMinute?: number;
      durationMinutes: number;
      baseVersion: bigint;
    }) => tripClient.editStopDuration(create(EditStopDurationRequestSchema, i)),
  );

export const useSetConstraint = () =>
  detailMutation((i: { tripId: string; constraints: TripConstraint; baseVersion: bigint }) =>
    tripClient.setConstraint(
      create(SetConstraintRequestSchema, {
        tripId: i.tripId,
        baseVersion: i.baseVersion,
        constraints: create(TripConstraintSchema, i.constraints),
      }),
    ),
  );

export const useAddStop = () =>
  detailMutation(
    (i: {
      tripId: string;
      dayId: string;
      stop: TripStop;
      baseVersion: bigint;
      /** Right after this stop of the day; unset appends. */
      afterStopId?: string;
    }) =>
      tripClient.addStop(
        create(AddStopRequestSchema, {
          tripId: i.tripId,
          dayId: i.dayId,
          stop: toProtoStop(i.stop),
          baseVersion: i.baseVersion,
          afterStopId: i.afterStopId,
        }),
      ),
    (trip, input) => {
      if (!input.stop.recommendationTrace) return;
      void recordRecommendationEvents([
        {
          eventType: "RECOMMENDATION_EVENT_TYPE_ADDED_TO_TRIP",
          trace: input.stop.recommendationTrace,
          poiId: input.stop.poiId,
          tripId: trip.id,
        },
      ]);
    },
  );

export const useRemoveStop = () =>
  detailMutation(
    (i: { tripId: string; stop: TripStop; baseVersion: bigint }) =>
      tripClient.removeStop(
        create(RemoveStopRequestSchema, {
          tripId: i.tripId,
          stopId: i.stop.id,
          baseVersion: i.baseVersion,
        }),
      ),
    (trip, input) => {
      if (!input.stop.recommendationTrace) return;
      void recordRecommendationEvents([
        {
          eventType: "RECOMMENDATION_EVENT_TYPE_REMOVED_FROM_TRIP",
          trace: input.stop.recommendationTrace,
          poiId: input.stop.poiId,
          tripId: trip.id,
        },
      ]);
    },
  );

export const useReplaceStop = () =>
  detailMutation(
    (i: { tripId: string; currentStop: TripStop; replacement: TripStop; baseVersion: bigint }) =>
      tripClient.replaceStop(
        create(ReplaceStopRequestSchema, {
          tripId: i.tripId,
          stopId: i.currentStop.id,
          replacement: toProtoStop(i.replacement),
          baseVersion: i.baseVersion,
        }),
      ),
    (trip, input) => {
      const events = [];
      if (input.currentStop.recommendationTrace) {
        events.push({
          eventType: "RECOMMENDATION_EVENT_TYPE_REMOVED_FROM_TRIP" as const,
          trace: input.currentStop.recommendationTrace,
          poiId: input.currentStop.poiId,
          tripId: trip.id,
          metadata: { action: "replaced" },
        });
      }
      if (input.replacement.recommendationTrace) {
        events.push({
          eventType: "RECOMMENDATION_EVENT_TYPE_ADDED_TO_TRIP" as const,
          trace: input.replacement.recommendationTrace,
          poiId: input.replacement.poiId,
          tripId: trip.id,
          metadata: { action: "replacement" },
        });
      }
      void recordRecommendationEvents(events);
    },
  );

/**
 * A write elsewhere (the Plan panel, an applied chat proposal) returned the
 * trip at a new version: cache it, keep the offline copy current, and mark
 * the list stale, since the calendar saves with the list's versions.
 */
/**
 * Who may apply suggestions: the owner, or a co-planner when the owner lets
 * co-planners apply.
 */
export const mayApplySuggestions = (
  trip: Pick<Trip, "owner" | "viewerRole" | "coPlannersMayApply">,
) => !trip.owner || (trip.viewerRole === "co_planner" && !!trip.coPlannersMayApply);

export const rememberTrip = (qc: QueryClient, trip: Trip): Trip => {
  // An answer overtaken by a newer one is not kept; the caller gets the one that is.
  const kept = storeTrip(qc, trip);
  void qc.invalidateQueries({ queryKey: tripKeys.list() });
  cacheTripOffline(kept);
  return kept;
};

// The trip's plan: dates, a stay per city, flights. Each has its own RPC
// (SaveTrip never touches them) and answers with the updated trip.
export const useSetTripDates = () =>
  detailMutation((i: { tripId: string; start: string; end: string; baseVersion: bigint }) =>
    planApi.setDates(i.tripId, i.start, i.end, i.baseVersion),
  );
export const useSetStay = () =>
  detailMutation((i: { tripId: string; stay: TripStay; baseVersion: bigint }) =>
    planApi.setStay(i.tripId, i.stay, i.baseVersion),
  );
export const useClearStay = () =>
  detailMutation((i: { tripId: string; cityName: string; baseVersion: bigint }) =>
    planApi.clearStay(i.tripId, i.cityName, i.baseVersion),
  );
export const useAddFlight = () =>
  detailMutation((i: { tripId: string; flight: FlightSearch; baseVersion: bigint }) =>
    planApi.addFlight(i.tripId, i.flight, i.baseVersion),
  );
export const useRemoveFlight = () =>
  detailMutation((i: { tripId: string; flightId: string; baseVersion: bigint }) =>
    planApi.removeFlight(i.tripId, i.flightId, i.baseVersion),
  );

export const useShareTrip = () =>
  useMutation(() => ({
    mutationFn: async (i: { tripId: string; isPublic: boolean }) =>
      tripClient.shareTrip(create(ShareTripRequestSchema, i)),
  }));

// ---- sharing ----

/** Sets who may open a trip; returns its link (empty for private). */
export const useSetTripVisibility = () => {
  const qc = useQueryClient();
  return useMutation(() => ({
    mutationFn: async (i: {
      tripId: string;
      visibility: TripVisibility;
      shareDetails?: boolean;
    }) => {
      const res = await tripClient.setTripVisibility(
        create(SetTripVisibilityRequestSchema, {
          tripId: i.tripId,
          visibility: visibilityToProto(i.visibility),
          shareDetails: i.shareDetails ?? false,
        }),
      );
      return {
        visibility: visibilityFromProto(res.visibility),
        shareCode: res.shareCode,
        shareUrl: res.shareUrl,
      };
    },
    onSuccess: (_res, vars) => {
      void qc.invalidateQueries({ queryKey: tripKeys.detail(vars.tripId) });
      void qc.invalidateQueries({ queryKey: tripKeys.list() });
    },
  }));
};

/** A trip opened by its share code; works signed out. */
export const useSharedTrip = (code: () => string | undefined) =>
  useAppQuery(() => ({
    queryKey: tripKeys.shared(code() ?? ""),
    enabled: !!code(),
    retry: false,
    queryFn: async () =>
      mapTrip(
        await tripClient.getSharedTrip(create(GetSharedTripRequestSchema, { shareCode: code()! })),
      ),
  }));

/** A friend's (or public) trip by id. */
export const useFriendTrip = (id: () => string | undefined) =>
  useAppQuery(() => ({
    queryKey: tripKeys.friendTrip(id() ?? ""),
    enabled: !!id(),
    retry: false,
    queryFn: async () =>
      mapTrip(
        await tripClient.getFriendTrip(create(GetFriendTripRequestSchema, { tripId: id()! })),
      ),
  }));

const pagination = (page = 1, pageSize = 20) => create(PaginationRequestSchema, { page, pageSize });

/** Trips friends shared with the caller, newest first. */
export const useFriendTrips = (enabled: () => boolean = () => true) =>
  useAppQuery(() => ({
    queryKey: tripKeys.friendFeed(),
    enabled: enabled(),
    queryFn: async () => {
      const res = await tripClient.listFriendTrips(
        create(ListFriendTripsRequestSchema, { pagination: pagination() }),
      );
      return res.trips.map(mapTrip);
    },
  }));

/** The trips of one user the caller may see (all of them for the owner). */
export const useUserTrips = (userId: () => string | undefined) =>
  useAppQuery(() => ({
    queryKey: tripKeys.byUser(userId() ?? ""),
    enabled: !!userId(),
    retry: false,
    queryFn: async () => {
      const res = await tripClient.listUserTrips(
        create(ListUserTripsRequestSchema, { userId: userId()!, pagination: pagination() }),
      );
      return res.trips.map(mapTrip);
    },
  }));

/** Copies a trip the caller may see into their own trips; returns the new id. */
export const useCopyTrip = () => {
  const qc = useQueryClient();
  return useMutation(() => ({
    mutationFn: async (source: { tripId?: string; shareCode?: string }) => {
      const res = await tripClient.copyTrip(
        create(CopyTripRequestSchema, {
          source: source.shareCode
            ? { case: "shareCode", value: source.shareCode }
            : { case: "tripId", value: source.tripId ?? "" },
        }),
      );
      capture("trip_copied", { via: source.shareCode ? "link" : "friend" });
      return res.tripId;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: tripKeys.list() });
    },
  }));
};

// Export a trip to ICS and trigger a browser download.
export const exportTripICS = async (tripId: string, trip?: Trip) =>
  exportTrip(tripId, ExportFormat.ICS, trip);

/** Export trip as PDF (Pro-gated on server for multi-day; client soft-gates UX). */
export const exportTripPDF = async (tripId: string, trip?: Trip) =>
  exportTrip(tripId, ExportFormat.PDF, trip);

/** Export trip as Markdown (Pro-only on server). */
export const exportTripMarkdown = async (tripId: string, trip?: Trip) =>
  exportTrip(tripId, ExportFormat.MARKDOWN, trip);

async function exportTrip(tripId: string, format: ExportFormat, trip?: Trip) {
  const res = await tripClient.exportTrip(create(ExportTripRequestSchema, { tripId, format }));
  const blob = new Blob([res.data as unknown as BlobPart], {
    type:
      res.contentType ||
      (format === ExportFormat.PDF
        ? "application/pdf"
        : format === ExportFormat.MARKDOWN
          ? "text/markdown;charset=utf-8"
          : "text/calendar"),
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download =
    res.filename ||
    (format === ExportFormat.PDF
      ? "trip.pdf"
      : format === ExportFormat.MARKDOWN
        ? "trip.md"
        : "trip.ics");
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  capture("trip_exported", {
    format: ExportFormat[format]?.toLowerCase() || String(format),
    day_count: trip?.days.length,
  });
  if (trip) {
    void recordRecommendationEvents(
      trip.days.flatMap((day) =>
        day.stops
          .filter((stop) => stop.recommendationTrace)
          .map((stop) => ({
            eventType: "RECOMMENDATION_EVENT_TYPE_EXPORTED" as const,
            trace: stop.recommendationTrace!,
            poiId: stop.poiId,
            tripId,
            metadata: { format: ExportFormat[format]?.toLowerCase() || String(format) },
          })),
      ),
    );
  }
}

// ---- trip tracking (kept/draft, delete and restore, days, notes, history) ----

/** One saved version of a trip, as the history list shows it. */
export interface TripVersionRow {
  version: bigint;
  createdAt: string;
  source: string;
  summary: string;
}

/**
 * The tracking calls as plain async functions, like `tripEdits`. All are
 * owner-only on the server. Rename, days, notes and restore carry the
 * `baseVersion` the caller last saw (a stale one answers FailedPrecondition,
 * see `isTripConflict`); keep, delete and restore-deleted do not.
 */
export const tripTracking = {
  setKept: async (tripId: string, kept: boolean) =>
    mapTrip(await tripClient.setTripKept(create(SetTripKeptRequestSchema, { tripId, kept }))),
  rename: async (i: { tripId: string; title: string; baseVersion: bigint }) =>
    mapTrip(await tripClient.renameTrip(create(RenameTripRequestSchema, i))),
  remove: async (tripId: string): Promise<void> => {
    await tripClient.deleteTrip(create(DeleteTripRequestSchema, { tripId }));
  },
  restoreDeleted: async (tripId: string) =>
    mapTrip(
      await tripClient.restoreDeletedTrip(create(RestoreDeletedTripRequestSchema, { tripId })),
    ),
  addDay: async (i: { tripId: string; baseVersion: bigint; afterDayId?: string }) =>
    mapTrip(await tripClient.addDay(create(AddDayRequestSchema, i))),
  removeDay: async (i: { tripId: string; dayId: string; baseVersion: bigint }) =>
    mapTrip(await tripClient.removeDay(create(RemoveDayRequestSchema, i))),
  setStopNote: async (i: { tripId: string; stopId: string; note: string; baseVersion: bigint }) =>
    mapTrip(await tripClient.setStopNote(create(SetStopNoteRequestSchema, i))),
  /** Newest first. The server keeps the last 50. */
  listVersions: async (tripId: string): Promise<TripVersionRow[]> => {
    const res = await tripClient.listTripVersions(
      create(ListTripVersionsRequestSchema, {
        tripId,
        pagination: create(PaginationRequestSchema, { page: 1, pageSize: 50 }),
      }),
    );
    return res.versions.map((v) => ({
      version: v.version,
      createdAt: v.createdAt ? timestampDate(v.createdAt).toISOString() : "",
      source: v.source,
      summary: v.summary,
    }));
  },
  restoreVersion: async (i: { tripId: string; version: bigint; baseVersion: bigint }) =>
    mapTrip(await tripClient.restoreTripVersion(create(RestoreTripVersionRequestSchema, i))),
};

const tracked = <TInput>(
  fn: (input: TInput) => Promise<Trip>,
  afterSuccess?: (trip: Trip, input: TInput) => void,
) => tripMutation(fn, afterSuccess, { tracking: true });

/**
 * Keep or un-keep. Always marks the lists stale: `settleTrip` compares
 * `savedAt` with the cached detail, and a row toggled from a list may have no
 * detail cached, so an un-keep would compare undefined with undefined.
 */
export const useSetTripKept = () => {
  const qc = useQueryClient();
  return tracked(
    (i: { tripId: string; kept: boolean }) => tripTracking.setKept(i.tripId, i.kept),
    () => void qc.invalidateQueries({ queryKey: tripKeys.list() }),
  );
};
export const useRenameTrip = () => tracked(tripTracking.rename);
export const useRestoreDeletedTrip = () => tracked(tripTracking.restoreDeleted);
export const useAddDay = () => tracked(tripTracking.addDay);
export const useRemoveDay = () => tracked(tripTracking.removeDay);
export const useSetStopNote = () => tracked(tripTracking.setStopNote);
export const useRestoreTripVersion = () => tracked(tripTracking.restoreVersion);

/**
 * Deletes a trip server side and marks the lists stale. It leaves the cached
 * trip in place: the caller (which may be the open editor, about to navigate
 * away) decides when to `evictTrip`.
 */
export const useDeleteTrip = () => {
  const qc = useQueryClient();
  return useMutation(() => ({
    mutationFn: (tripId: string) => tripTracking.remove(tripId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: tripKeys.list() }),
    onError: (err: unknown) => void noteTripTrackingUnimplemented(qc, err),
  }));
};

/**
 * A trip's saved versions, newest first. Enable only where tracking is "new".
 * Every edit writes a version, from many places (the editor, the itinerary
 * page, the Plan panel, chat), so the list is never fresh: each open refetches.
 */
export const useTripVersions = (id: () => string, enabled: () => boolean) =>
  useAppQuery(() => ({
    queryKey: tripKeys.versions(id()),
    enabled: enabled() && !!id(),
    staleTime: 0,
    queryFn: () => tripTracking.listVersions(id()),
  }));

/** A cached Recently deleted list: `listFiltered("deleted", …)`. */
const isDeletedList = (key: readonly unknown[]) => key[2] === "filter" && key[3] === "deleted";

/**
 * A trip was deleted: forget it everywhere this browser holds it (its detail
 * and history queries, its row in every cached list, its offline copy, and
 * the link from any device copy), list it under every cached Recently deleted
 * list, then mark the lists stale. The move between lists happens at once, so
 * until the refetch lands no page sees the trip in no list at all (Saved would
 * show its twin and device copy under Older saves).
 */
export async function evictTrip(qc: QueryClient, trip: Trip): Promise<void> {
  const tripId = trip.id;
  // The freshest copy, read before the detail goes.
  const deleted = qc.getQueryData<Trip>(tripKeys.detail(tripId)) ?? trip;
  qc.removeQueries({ queryKey: tripKeys.detail(tripId) });
  qc.removeQueries({ queryKey: tripKeys.versions(tripId) });
  for (const [key, old] of qc.getQueriesData<Trip[]>({ queryKey: tripKeys.list() })) {
    if (!Array.isArray(old)) continue;
    const without = old.filter((t) => t.id !== tripId);
    qc.setQueryData<Trip[]>(key, isDeletedList(key) ? [deleted, ...without] : without);
  }
  // "" is no account, not an account: let the offline cache use the signed-in one.
  removeCachedTrip(tripId, trip.userId || undefined);
  try {
    await detachTripFromDeviceCopies(tripId);
  } finally {
    void qc.invalidateQueries({ queryKey: tripKeys.list() });
  }
}
