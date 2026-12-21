/* ============================================================
   What a page needs to decide before it shows a trip's live day:
   which view opens, on which day, and what the visitor may do.

   Pure, and apart from the screen itself, so a page can ask
   without loading the screen's code.
   ============================================================ */

import type { FixChip } from "@/lib/api/fix-day";
import type { Trip, TripDay } from "@/lib/api/trips";

/** `left` is the leftovers walk: the day screen over one city's open and skipped stops. */
export type TripViewName = "day" | "overview" | "left";
export type TripDayAccess = "owner" | "read_only" | "signed_out";

/** A day worth opening the day screen on: it has stops and is not spent travelling. */
export const dayOpens = (day: Pick<TripDay, "stops" | "travelDay">): boolean =>
  day.stops.length > 0 && day.travelDay !== true;

const sameDate = (iso: string | undefined, today: Date): boolean => {
  if (!iso) return false;
  const local = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return iso.slice(0, 10) === local;
};

/**
 * The day the day screen opens on, or nothing when the trip should open on
 * Overview instead. Today's day when the trip is under way (a travel day or
 * an empty one means Overview); otherwise the first day with stops.
 */
export function openingDayId(trip: Pick<Trip, "days">, today: Date): string | undefined {
  const now = trip.days.find((d) => sameDate(d.date, today));
  if (now) return dayOpens(now) ? now.id : undefined;
  return trip.days.find(dayOpens)?.id;
}

/** The day a `?day=` names, by its number. */
export function dayIdFromParam(trip: Pick<Trip, "days">, param: unknown): string | undefined {
  if (typeof param !== "string" || !/^\d+$/.test(param)) return undefined;
  return trip.days.find((d) => d.dayNumber === Number(param))?.id;
}

export const viewFromParam = (param: unknown): TripViewName | undefined =>
  param === "day" || param === "overview" || param === "left" ? param : undefined;

/** The city a `?city=` names, as the walk keys it. */
export const cityFromParam = (param: unknown): string | undefined =>
  typeof param === "string" && param !== "" ? param : undefined;

/**
 * The view a link may open. The walk is the owner's, and only with the switch
 * on; for anyone else a `?view=left` link is a plain link.
 */
export function allowedView(
  asked: TripViewName | undefined,
  i: { owner: boolean; progressOn: boolean },
): TripViewName | undefined {
  if (asked === "left") return i.owner && i.progressOn ? "left" : undefined;
  return asked;
}

const FIX_WORDS: Record<string, FixChip> = {
  late: "running_late",
  rain: "raining",
  closed: "closed",
  cut: "cut_one",
};

/**
 * The chip a `?fix=` link names. The server sends `rain` and `closed` in its
 * notifications; `late` and `cut` are the other two chips.
 */
export const fixFromParam = (param: unknown): FixChip | undefined =>
  typeof param === "string" && Object.hasOwn(FIX_WORDS, param) ? FIX_WORDS[param] : undefined;

export interface ViewChoiceInput {
  /** `?view=`, when the link says. The walk is decided before this is asked. */
  asked?: Exclude<TripViewName, "left">;
  /**
   * The link points at something that lives in Overview: `?swap=`, or a
   * `#fragment`. It goes there unless the link says otherwise.
   */
  pointsIntoOverview: boolean;
  /** Suggestions wait for the viewer's answer, which only Overview can take. */
  suggestionsWaiting?: boolean;
  /** The day `?day=` names, when it names one. */
  askedDay?: Pick<TripDay, "stops" | "travelDay">;
  /** What the trip opens on with a plain link (see `openingDayId`). */
  openingDayId?: string;
}

/** Day or Overview, for a link that may or may not say. */
export function chooseView(input: ViewChoiceInput): Exclude<TripViewName, "left"> {
  if (input.asked) return input.asked;
  if (input.pointsIntoOverview) return "overview";
  if (input.askedDay) return dayOpens(input.askedDay) ? "day" : "overview";
  if (input.suggestionsWaiting) return "overview";
  return input.openingDayId ? "day" : "overview";
}

/**
 * Signed in, for deciding what a visitor may do with a trip. The session
 * token counts by itself: an owner who is offline, or whose profile call
 * failed or has not answered yet, is still the owner, and whether the trip is
 * theirs is in the trip (the cached copy included), not in the profile.
 */
export const holdsSession = (profileLoaded: boolean, token: string | null | undefined): boolean =>
  profileLoaded || !!token;

/** Only the owner ticks and reorders: the server refuses everyone else. */
export function dayAccessOf(
  trip: Pick<Trip, "owner" | "viewerRole">,
  signedIn: boolean,
): TripDayAccess {
  if (!signedIn) return "signed_out";
  return !trip.owner && (trip.viewerRole ?? "owner") === "owner" ? "owner" : "read_only";
}

/** The trip with one stop's tick written in: what a saved tick does to the page's copy. */
export function withStopMark<T extends Pick<Trip, "days">>(
  trip: T,
  stopId: string,
  mark: "open" | "done" | "skipped",
  at: string = new Date().toISOString(),
): T {
  return {
    ...trip,
    days: trip.days.map((d) =>
      d.stops.some((s) => s.id === stopId)
        ? {
            ...d,
            stops: d.stops.map((s) =>
              s.id === stopId
                ? {
                    ...s,
                    mark,
                    statusAt: mark === "open" ? undefined : at,
                    fromHistory: undefined,
                  }
                : s,
            ),
          }
        : d,
    ),
  };
}

/** The trip with these stops ticked as seen before: what a bulk "Mark them seen" does to the page's copy. */
export function withSeenStops<T extends Pick<Trip, "days">>(
  trip: T,
  stopIds: readonly string[],
  at: string = new Date().toISOString(),
): T {
  const ids = new Set(stopIds);
  return {
    ...trip,
    days: trip.days.map((d) =>
      d.stops.some((s) => ids.has(s.id))
        ? {
            ...d,
            stops: d.stops.map((s) =>
              ids.has(s.id) ? { ...s, mark: "done", fromHistory: true, statusAt: at } : s,
            ),
          }
        : d,
    ),
  };
}

/**
 * The trip without what a tick changes: the marks, the day a last tick
 * finishes, and the draft the first one keeps. Two trips that differ only by
 * ticks are the same plan.
 */
export const planOf = (trip: Trip): Trip => ({
  ...trip,
  savedAt: undefined,
  finishedAt: undefined,
  walkVisits: undefined,
  updatedAt: "",
  days: trip.days.map((d) => ({
    ...d,
    completedAt: undefined,
    stops: d.stops.map((s) => ({
      ...s,
      mark: undefined,
      statusAt: undefined,
      fromHistory: undefined,
    })),
  })),
});

/**
 * What /itinerary shows.
 *
 *  - "page": the page as it always was, with no way to the day. While the
 *    answer streams, before the trip behind it has been read (or when there
 *    is none: signed out, a device copy), and on a multi-city page.
 *  - "day": the live day.
 *  - "overview": the page as it always was, with the way back to the day.
 */
export type ItineraryScreen = "page" | "day" | "overview";

export function itineraryScreen(i: {
  /** The trip behind the itinerary has been read from the server. */
  tripReady: boolean;
  /** How many days that trip has. */
  days: number;
  /** The answer is still arriving. */
  streaming: boolean;
  multiCity: boolean;
  /** The trip has a day worth opening on (see `openingDayId`). */
  opensOnDay: boolean;
  /** What the traveller last chose on this page, if anything. */
  picked?: "day" | "overview";
}): ItineraryScreen {
  if (!i.tripReady || i.streaming || i.multiCity || i.days === 0) return "page";
  return (i.picked ?? (i.opensOnDay ? "day" : "overview")) === "day" ? "day" : "overview";
}
