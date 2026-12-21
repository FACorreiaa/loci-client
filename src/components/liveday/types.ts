/* What the live day screen asks of whoever hosts it. */

import type { FixDayResponse } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import type { FixChip, FixDayInput } from "@/lib/api/fix-day";
import type { Trip } from "@/lib/api/trips";
import type { Fix } from "@/lib/liveday/arrival";
import type { DayModelOptions } from "@/lib/liveday/day-model";
import type { DayPlace } from "@/lib/liveday/day-places";
import type { FetchLegs } from "@/lib/liveday/leg-cache";
import type { MarkInput } from "@/lib/liveday/marks";
import type { LocationState } from "@/lib/liveday/origin";
import type {
  AddInput,
  LockInput,
  MoveInput,
  RemoveInput,
  ReorderInput,
} from "@/lib/liveday/reorder-queue";
import type { OrderAnswer, OrderRequest } from "@/lib/liveday/stop-order";
import type { Coord } from "@/lib/liveday/types";

/**
 * Who is looking. Only the trip's owner reorders, ticks and removes; everyone
 * else gets the same route to read, and a signed-out visitor is told that
 * signing in is what unlocks the rest.
 */
export type LiveDayAccess = "owner" | "read_only" | "signed_out";

/** The server calls the screen makes. The host supplies them, so it decides where the trip lives. */
export interface LiveDayApi {
  /** ReorderStops. Resolves with the trip as saved. */
  reorderStops(input: ReorderInput): Promise<Trip>;
  /** MoveStop. Resolves with the trip as saved. */
  moveStop(input: MoveInput): Promise<Trip>;
  fetchTrip(tripId: string): Promise<Trip>;
  /** MarkStop. Rejects when the tick did not land. */
  markStop(input: MarkInput): Promise<unknown>;
  /**
   * AddStop, at the end of the day. Resolves with the trip as saved. Left
   * out, the day has no "Add stop".
   */
  addStop?(input: AddInput): Promise<Trip>;
  /** RemoveStop. Left out, rows offer no remove. */
  removeStop?(input: RemoveInput): Promise<Trip>;
  /** SetStopLocked. Resolves with the trip as saved. Left out, rows offer no lock. */
  setStopLocked?(input: LockInput): Promise<Trip>;
  /** SuggestStopOrder; saves nothing. Left out, the day has no "Best order". */
  suggestStopOrder?(request: OrderRequest): Promise<OrderAnswer>;
  /** FixDay. Left out, the day has no "Fix my day" chips. */
  fixDay?(input: FixDayInput): Promise<FixDayResponse>;
  /** True for the server's "the trip changed underneath you" (FailedPrecondition). */
  isConflict(err: unknown): boolean;
}

/** The device's position, as the screen reads it. `locationFromContext` makes one. */
export interface LiveLocation {
  state: () => LocationState;
  /** The latest fix with its accuracy; null before the first one. */
  fix: () => Fix | null;
  /**
   * Holds a live watch and answers with the way to let go of it. `prompt`
   * is passed only from a tap: without it nothing may ask for permission.
   */
  watch(opts?: { prompt?: boolean }): () => void;
}

/** A place the start picker's search found. */
export interface FoundPlace {
  name: string;
  detail?: string;
  position: Coord;
}

/** What is waiting in the host's other view, which the day screen does not show. */
export interface OverviewWaiting {
  suggestions: number;
  /** Comments nobody has read here yet. */
  comments: number;
}

export interface LiveDayProps {
  /**
   * The latest trip the host has; the screen never fetches it by itself.
   * Left out (or with `loading`), the screen draws its skeleton.
   */
  trip?: Trip;
  /** The day on screen, and the traveller asking for another. */
  dayId: string;
  onDayChange: (dayId: string) => void;
  access: LiveDayAccess;
  api: LiveDayApi;
  /**
   * The server answered with a newer trip (a save, or the refetch after a
   * conflict). The host stores it and hands it back as `trip`.
   */
  onTrip: (trip: Trip) => void;
  /**
   * A tick was saved. Required: the host writes it into its trip, because once
   * the server has it the screen shows whatever `trip` says, and a host that
   * ignored this would see the tick flip back.
   */
  onMarkSaved: (stopId: string, status: "open" | "done" | "skipped") => void;
  /** The trip is still on its way: draw the skeleton. */
  loading?: boolean;
  /** The host's other view of the trip; shown as "Overview" at the end of the day tabs. */
  onOverview?: () => void;
  /** Counted on "Overview", so that nobody misses it from here. */
  overviewWaiting?: OverviewWaiting;
  /** Where signing in happens, for the signed-out note. Defaults to /auth/signin. */
  signInHref?: string;
  /** Searches places for the start picker. Left out, the picker has no search. */
  searchPlaces?: (query: string, city: string | undefined) => Promise<FoundPlace[]>;
  /** Defaults to the browser's own online state. */
  online?: boolean;
  /** Defaults to the app's LocationContext. */
  location?: LiveLocation;
  /** Defaults to Mapbox Directions with the map's token. */
  fetchLegs?: FetchLegs;
  /** See `DayModelOptions.movedFar`. */
  movedFar?: DayModelOptions["movedFar"];
  /**
   * The server locks stops and suggests orders (`useStopOrderSupport() ===
   * "new"`). Until it is true, rows offer no lock and the day no Best order.
   */
  orderTools?: boolean;
  /**
   * False while the host has not yet heard whether the server has them; the
   * leftovers walk waits for the answer within its order wait. Defaults to true.
   */
  orderToolsKnown?: boolean;
  /**
   * The search's other places (restaurants, sights, hotels), for "Food &
   * sights" on the map. Asked once, the first time the traveller turns it on;
   * without it the day offers no such toggle.
   */
  loadPlaces?: () => Promise<DayPlace[]>;
  /** A chip tapped on another screen (`?fix=`): the day opens with it chosen. Needs `api.fixDay`. */
  fixPreset?: { chip: FixChip; stopId?: string };
  /**
   * Present, the screen is the leftovers walk: one city's open and skipped
   * stops across the trip, in place of `dayId`'s. `city` is the city the
   * link asks for (a city key); `onCity` is told the city the walk is on, or
   * the one the traveller picks, so the host can write it into its address.
   */
  leftovers?: { city?: string; onCity: (cityKey: string) => void };
}
