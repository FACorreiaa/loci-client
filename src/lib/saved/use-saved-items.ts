// One hook behind /saved: favourites from the account, itineraries from the
// account and from this device, folded into a single list of rows.
import { createMemo, createSignal, onCleanup } from "solid-js";
import { useAuth } from "~/contexts/AuthContext";
import { useFavoritesList } from "~/lib/api/favorites";
import { useAllUserItineraries } from "~/lib/api/itineraries";
import { useTripProgress } from "~/lib/api/entitlements";
import { useTripTracking } from "~/lib/api/trip-capability";
import { useTrips, type Trip } from "~/lib/api/trips";
import { listOfflineItineraries, type OfflineItinerary } from "~/lib/itinerary-offline-store";
import { mergeSavedItineraries } from "~/lib/saved-itineraries";
import { composeTripRows } from "./older-saves";
import { countSaved, itinerariesToSaved, placesToSaved, sortSaved } from "./collect";
import type { SavedErrors, SavedItem, SavedStatus } from "./types";

export function useSavedItems() {
  const { isAuthenticated } = useAuth();

  // Both queries are enabled by an accessor so they run once auth settles,
  // not only if auth happened to be known when the page mounted.
  const favoritesQuery = useFavoritesList({ enabled: () => isAuthenticated() });
  const itinerariesQuery = useAllUserItineraries({ enabled: () => isAuthenticated() });

  // Kept trips, and drafts and deleted ones (never listed, but their twin
  // bookmarks and device copies stay hidden: a trip moved to drafts must not
  // reappear under Older saves), are asked for only on a server that tracks
  // trips, and only the caller's own: every row action is owner-only.
  const tracking = useTripTracking();
  const progressOn = useTripProgress();
  const wantTrips = () => isAuthenticated() && tracking() === "new";
  const keptQuery = useTrips({ filter: "kept", includeMember: false, enabled: wantTrips });
  const draftsQuery = useTrips({ filter: "drafts", includeMember: false, enabled: wantTrips });
  const deletedQuery = useTrips({ filter: "deleted", includeMember: false, enabled: wantTrips });

  // Device copies do not need an account, and must still list when signed out.
  // Loaded into plain signals rather than read as an async value: a pending
  // async read in `items` or `status` would hold the whole page behind the
  // nearest loading boundary, for a list that is empty until it arrives anyway.
  const [offline, setOffline] = createSignal<OfflineItinerary[]>([]);
  const [offlineLoading, setOfflineLoading] = createSignal(true);
  // Asked for straight away, as the page is set up, not once it has settled:
  // the account's queries can keep it unsettled for as long as they take.
  let gone = false;
  onCleanup(() => {
    gone = true;
  });
  void listOfflineItineraries()
    .catch((): OfflineItinerary[] => [])
    .then((list) => {
      if (gone) return;
      setOffline(list);
      setOfflineLoading(false);
    });

  // Guarded reads: touching `.data` while a query is pending suspends up to the
  // app-wide loading boundary, which would flash the whole route.
  const favorites = () => (favoritesQuery.isSuccess ? (favoritesQuery.data?.favorites ?? []) : []);
  const cloud = () =>
    itinerariesQuery.isSuccess ? (itinerariesQuery.data?.itineraries ?? []) : [];

  // The trip-aware list needs the kept trips. Until they are in, or if they
  // cannot be read, the list is today's: bookmarks must never vanish because a
  // newer call is slow or failing, or because the server just lost the feature.
  const keptTrips = (): Trip[] => (keptQuery.isSuccess ? (keptQuery.data ?? []) : []);
  const tripAware = () => tracking() === "new" && keptQuery.isSuccess;

  const items = createMemo<SavedItem[]>(() => {
    const places = placesToSaved(favorites());
    if (!tripAware()) {
      const today = itinerariesToSaved(mergeSavedItineraries(offline(), cloud()));
      return sortSaved([...places, ...today]);
    }
    // Known but not listed. Until its query is in, each hides nothing. Drafts
    // hide their twins by id and session only, never by title alone.
    const deleted = deletedQuery.isSuccess ? (deletedQuery.data ?? []) : [];
    const drafts = draftsQuery.isSuccess ? (draftsQuery.data ?? []) : [];
    const { trips, older } = composeTripRows(keptTrips(), deleted, offline(), cloud(), drafts, {
      progress: progressOn(),
    });
    // Older saves trail every kept row, whatever their dates.
    return [
      ...sortSaved([...places, ...trips]),
      ...sortSaved(itinerariesToSaved(older, { legacy: true })),
    ];
  });

  const counts = createMemo(() => countSaved(items()));

  const errors = createMemo<SavedErrors>(() => ({
    places: favoritesQuery.isError ? favoritesQuery.error : undefined,
    itineraries: itinerariesQuery.isError ? itinerariesQuery.error : undefined,
  }));

  /**
   * A partial failure is not a failure: device copies survive a dead account,
   * and favourites survive a dead bookmarks call. "error" is reserved for
   * having nothing to show AND a reason why.
   */
  const status = createMemo<SavedStatus>(() => {
    if (offlineLoading()) return "loading";
    if (!isAuthenticated()) return offline().length > 0 ? "ready" : "signed-out";
    if (favoritesQuery.isLoading || itinerariesQuery.isLoading) return "loading";
    const failed = favoritesQuery.isError && itinerariesQuery.isError;
    if (failed && items().length === 0) return "error";
    return "ready";
  });

  return { items, counts, status, errors, keptTrips, tripAware };
}
