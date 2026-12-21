// Bookmarks that predate trip tracking, or that were written by a build that
// does not know about it. A kept trip is the thing to show; its twin bookmark
// (the same itinerary, saved the old way) must not appear beside it.
import type { OfflineItinerary } from "~/lib/itinerary-offline-store";
import {
  mergeSavedItineraries,
  type CloudBookmark,
  type SavedItinerary,
} from "~/lib/saved-itineraries";
import type { Trip } from "~/lib/api/trips";
import { cardProgressLine } from "~/lib/trips/progress";
import type { SavedItineraryItem } from "./types";

export interface ProgressOpts {
  progress?: boolean;
  now?: Date;
}

const normTitle = (s: string | undefined): string =>
  (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** Kept trips → rows. Each opens the trip, and the trip's own date is the row's. */
export function tripsToSaved(trips: Trip[], opts?: ProgressOpts): SavedItineraryItem[] {
  const now = opts?.now ?? new Date();
  return trips.map((t) => ({
    kind: "itinerary" as const,
    key: `trip:${t.id}`,
    title: t.title || "Untitled",
    cityName: t.cityName,
    savedAt: t.savedAt ?? "",
    typeLabel: "route",
    stopCount: t.days.reduce((n, d) => n + d.stops.length, 0) || undefined,
    tripId: t.id,
    href: `/trips/${t.id}`,
    ...(opts?.progress ? { progress: cardProgressLine(t, now) } : {}),
  }));
}

/**
 * A device copy belongs to a trip when it names it, or when its id (the chat
 * session) is one the trip was made from. Deleting a trip detaches `tripId`
 * from its copies, so the session is what still links them, and what links a
 * copy back after Undo.
 */
const copyBelongsTo = (copy: OfflineItinerary, t: Trip): boolean =>
  copy.tripId === t.id ||
  copy.id === t.sourceSessionId ||
  (t.cities ?? []).some((c) => c.sessionId === copy.id);

/**
 * The bookmarks to list as Older saves: those that match no kept, hidden or
 * draft trip. Hidden trips are the caller's deleted ones: a deleted trip's
 * twin stays hidden while the trip can still be restored. Drafts are trips not
 * kept yet, whose twins stay hidden while they can be kept again.
 *
 * A bookmark is a twin when any of these holds:
 *  1. its id is a trip id;
 *  2. its session is the trip's source session or one of its cities' sessions;
 *  3. it folds into a device copy (by the rule `mergeSavedItineraries` uses:
 *     session, then title) whose `tripId` is one of those trips;
 *  4. it has no session and its title equals a trip's title, ignoring case
 *     and runs of whitespace.
 *
 * Drafts count for rules 1 and 2, and for rule 3 only when the bookmark folds
 * into the copy by session. A title alone does not tie a bookmark to a trip
 * the user never kept, so rule 4 and rule 3's title leg ignore drafts.
 */
export function splitOlderSaves(
  bookmarks: CloudBookmark[],
  kept: Trip[],
  hidden: Trip[],
  offline: OfflineItinerary[],
  drafts: Trip[] = [],
): CloudBookmark[] {
  const titled = [...kept, ...hidden];
  const trips = [...titled, ...drafts];
  const tripIds = new Set(trips.map((t) => t.id));
  const sessions = new Set<string>();
  const titles = new Set<string>();
  for (const t of trips) {
    if (t.sourceSessionId) sessions.add(t.sourceSessionId);
    for (const c of t.cities ?? []) if (c.sessionId) sessions.add(c.sessionId);
  }
  for (const t of titled) {
    const title = normTitle(t.title);
    if (title) titles.add(title);
  }

  // Rule 3 runs the real merge once over all bookmarks, so two bookmarks
  // cannot both fold into one device copy, exactly as on the list itself.
  const folded = new Set<string>();
  for (const m of mergeSavedItineraries(offline, bookmarks)) {
    if (!m.cloudId || !m.offlineId) continue;
    const copy = offline.find((o) => o.id === m.offlineId);
    if (!copy) continue;
    if (titled.some((t) => copyBelongsTo(copy, t))) {
      folded.add(m.cloudId);
      continue;
    }
    // A draft's copy takes only a bookmark it shares a session with.
    const bySession = bookmarks.some((b) => b.id === m.cloudId && b.session_id === copy.id);
    if (bySession && drafts.some((t) => copyBelongsTo(copy, t))) folded.add(m.cloudId);
  }

  return bookmarks.filter((b) => {
    if (tripIds.has(b.id)) return false;
    if (b.session_id && sessions.has(b.session_id)) return false;
    if (folded.has(b.id)) return false;
    if (!b.session_id && titles.has(normTitle(b.title))) return false;
    return true;
  });
}

export interface ItineraryRows {
  /** Kept trips, then the older saves, as the hub lists them. */
  trips: SavedItineraryItem[];
  older: SavedItinerary[];
}

/**
 * Splits device copies and bookmarks around the kept trips: a device copy of a
 * kept trip folds into that trip's row (keeping its offline badge), and the
 * rest merge with the surviving bookmarks into the older saves. `hidden`
 * trips (deleted ones) and `drafts` list no row, and neither do their copies
 * (matched by trip id or session). See `splitOlderSaves` for which bookmarks
 * a draft hides.
 */
export function composeTripRows(
  kept: Trip[],
  hidden: Trip[],
  offline: OfflineItinerary[],
  bookmarks: CloudBookmark[],
  drafts: Trip[] = [],
  opts?: ProgressOpts,
): ItineraryRows {
  const copyOf = new Map<string, OfflineItinerary>();
  const known = [...kept, ...hidden, ...drafts];
  const rest: OfflineItinerary[] = [];
  for (const o of offline) {
    // A copy of a known trip never lists on its own: a kept trip's first copy
    // folds into its row (and shows the badge), the rest and a hidden or draft
    // trip's stay out of sight while it can still be restored or kept.
    const owner = known.find((t) => copyBelongsTo(o, t));
    if (!owner) rest.push(o);
    else if (kept.includes(owner) && !copyOf.has(owner.id)) copyOf.set(owner.id, o);
  }
  const trips = tripsToSaved(kept, opts).map((row) => {
    const copy = row.tripId ? copyOf.get(row.tripId) : undefined;
    return copy ? { ...row, offlineId: copy.id } : row;
  });
  const older = mergeSavedItineraries(
    rest,
    splitOlderSaves(bookmarks, kept, hidden, offline, drafts),
  );
  return { trips, older };
}
