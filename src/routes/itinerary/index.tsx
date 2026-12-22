import {
  createSignal,
  createMemo,
  createEffect,
  Show,
  For,
  Loading,
  onCleanup,
  onSettled,
  untrack,
  flush,
} from "solid-js";
import { lazyChunk } from "@/lib/lazyChunk";
import { useSearchParams, useNavigate } from "@solidjs/router";
import { createSessionKey } from "~/lib/runs/session-key";
import { useStreamedRpc } from "@/lib/hooks/useStreamedRpc";
import { useTypedText } from "@/lib/hooks/useTypedText";
import { readActiveSession, useLiveSession } from "@/lib/streaming/live-stream-store";
import { resumeLiveSession } from "@/lib/streaming/resume-live";
import ItineraryStreamView, {
  type StopPlacement,
} from "@/components/itinerary/ItineraryStreamView";
import StopCard from "@/components/itinerary/StopCard";
import StopActions from "@/components/itinerary/StopActions";
import { dayCentroid } from "@/lib/itinerary/day-suggestions";
import { createTripView } from "@/lib/itinerary/createTripView";
import {
  mergeTripIntoStops,
  normalizeName,
  type ItineraryDayMeta,
} from "@/lib/itinerary/trip-view";
import { buildGooglePlaceUrl } from "@/lib/trip-kit";
import { capture } from "@/lib/analytics";
import { Plus } from "~/ui/icons";
import TripKit from "@/components/itinerary/TripKit";
import EditTripCTA from "@/components/trip/EditTripCTA";
import SectionHeader from "@/components/ui/SectionHeader";
import GastronomySection from "@/components/gastronomy/GastronomySection";
import { hasGastronomy } from "@/lib/api/gastronomy";
import type { CityGastronomy } from "@/lib/api/types";
import { hasItineraryContent, normalizeItineraryPayload } from "@/lib/itinerary/normalize-payload";
import {
  stopsFromCityResponse,
  type ItineraryStop,
  type StreamPhase,
} from "@/lib/itinerary/createItineraryStream";
// Editing panels open on demand, so they stay out of the route's first load.
// Each sits in its own Loading boundary: a lazy chunk must not suspend to the
// app-wide boundary and blank the page.
const EatNearbyPanel = lazyChunk(() => import("@/components/itinerary/EatNearbyPanel"));
const AddPlacePanel = lazyChunk(() => import("@/components/itinerary/AddPlacePanel"));
const DaySuggestions = lazyChunk(() => import("@/components/itinerary/DaySuggestions"));
const TripSharePanel = lazyChunk(() => import("@/components/social/TripSharePanel"));

const MapComponent = lazyChunk(() => import("@/components/features/Map/Map"));
const DetailedItemModal = lazyChunk(() => import("@/components/DetailedItemModal"));
import type { POI } from "@/components/features/Map/Map";
import { getChatSession } from "@/lib/api/llm";
import { getStoredSession, persistCompletedSession } from "@/lib/utils/chatUtils";

// Stops per itinerary day, used only when the server did not say.
//
// It used to be the rule rather than the fallback, which had the dependency
// backwards: days were derived from how many places came back, so a four-day
// trip with twenty-four places rendered as six. The server now assigns a day
// per stop; this only covers answers generated before it did.
const STOPS_PER_DAY = 4;

// Writes a result onto the page store the way the Solid 1 path setter did
// (data or route, by key): an object is merged into the one already
// there, anything else (or a first value) replaces it. Partial stream payloads
// rely on the merge: a later frame that omits a section must not drop it.
const mergeable = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
const assignMerged = (draft: any, key: "data" | "route", value: unknown): void => {
  const current = draft[key];
  if (mergeable(current) && mergeable(value)) Object.assign(current, value);
  else draft[key] = value;
};

// dayOf is which day a stop belongs to: the server's answer when there is one,
// otherwise the old bucketing.
const dayOf = (stop: { day?: number }, index: number): number =>
  typeof stop.day === "number" ? stop.day : Math.floor(index / STOPS_PER_DAY);
const toNum = (v: unknown): number =>
  typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : 0;
import SplitView from "@/components/layout/SplitView";
import { StopSwitcher } from "@/components/features/MultiCity/StopSwitcher";
import { LegRow } from "@/components/features/MultiCity/LegRow";
import {
  isMultiPayload,
  mapView,
  mergedResponse,
  multiShareText,
  parseStopsParam,
  routeFromTrip,
  tripIdToAdopt,
  tripWideResponse,
} from "@/components/features/MultiCity/multi-city-view";
import {
  fetchTrip,
  fetchTripForSession,
  isTripConflict,
  tripEdits,
  tripKeys,
  tripTracking,
  type Trip,
} from "@/lib/api/trips";
import { useMarkStop } from "@/lib/api/gamification";
import TripDayView from "@/components/trip/TripDayView";
import TripViewSwitch from "@/components/trip/TripViewSwitch";
import type { LiveDayApi } from "@/components/liveday/types";
import {
  noteStopOrderUnimplemented,
  setStopLocked,
  suggestStopOrder,
  useStopOrderSupport,
} from "@/lib/api/stop-order";
import {
  dayAccessOf,
  holdsSession,
  itineraryScreen,
  openingDayId,
  withStopMark,
} from "@/lib/trips/live-day-host";
import { getAuthToken } from "@/lib/auth/tokens";
import { toastForMark } from "@/lib/trips/mark-toast";
import { useTripProgress } from "@/lib/api/entitlements";
import { useTripTracking, noteTripTrackingUnimplemented } from "@/lib/api/trip-capability";
import { useQueryClient } from "@tanstack/solid-query";
import {
  isSavedState,
  savedLabel,
  bookmarkRequest,
  saveMultiCity as saveMultiCityTrip,
  saveToAccount,
  serverStopNotes,
} from "@/lib/itinerary/save";
import { CityInfoHeader } from "@/components/ui/CityInfoHeader";
import LocalWeather from "@/components/LocalWeather";
import TripMoney from "@/components/TripMoney";
import LayerLegend, { type LayerVisibility } from "@/components/features/Map/LayerLegend";
import { isLocatedAlert, useLocalContext } from "@/lib/api/localContext";
import { ActionToolbar } from "@/components/ui/ActionToolbar";
import { StreamErrorCard } from "@/components/ui/StreamErrorCard";
import { FloatingChat } from "@/components/features/Chat/FloatingChat";
import { useSaveItineraryMutation } from "@/lib/api/itineraries";
import { useUserSubscription } from "@/lib/api/billing";
import { canUsePro } from "@/lib/subscription";
import { pinnedTripStart, type TripStop } from "@/lib/trip-kit";
import { parseTripDate } from "@/lib/trip-format";
import { useAuth } from "@/contexts/AuthContext";
import {
  saveItineraryOffline,
  getOfflineItinerary,
  markItineraryReconciled,
  updateItineraryMeta,
} from "@/lib/itinerary-offline-store";
import { SHARE_HOME_URL, type SharePayload } from "@/lib/share";
import { strangerLinkFor } from "@/lib/social/visibility";
import { FindFlightsButton } from "~/components/flights/FindFlightsDialog";
import DayStartLine from "~/components/trip/DayStartLine";
import { createDayStarts } from "~/lib/itinerary/day-starts";

/**
 * Keyed on the search it shows, so Open from a toast to this same route with
 * another sessionId remounts the body and its restore logic runs for that
 * session (Solid Router keeps a route mounted across query changes). A search
 * this page starts itself writes its id into the URL once the server names
 * it; the page adopts that id first so the step does not remount it.
 */
export default function ItineraryPage() {
  const [searchParams] = useSearchParams();
  const session = createSessionKey(() => searchParams);
  return (
    <Show when={session.key()} keyed>
      {(_key) => <ItineraryView adopt={session.adopt} />}
    </Show>
  );
}

function ItineraryView(props: { adopt: (sessionId: string) => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  let mounted = true;
  onCleanup(() => (mounted = false));
  const navigate = useNavigate();
  const [layers, setLayers] = createSignal<LayerVisibility>({
    stops: true,
    routes: true,
    alerts: true,
  });
  // No defaults. These used to fall back to "Show me an itinerary" and
  // "London", so a lost session id — which happens whenever a payload-less
  // COMPLETE frame maps sessionId to "" — silently streamed a generic London
  // itinerary to somebody who had asked about Funchal. Streaming the wrong city
  // is worse than showing nothing, so an absent query renders the empty state
  // instead.
  //
  // Read once on purpose (hence untrack): this view is keyed on its session
  // (see ItineraryPage), and what was asked must not change under a running
  // search when the page later rewrites its own URL.
  const asked = untrack(() => ({
    message: (searchParams.message as string | undefined) || "",
    cityName: (searchParams.cityName as string | undefined) || "",
    profileId: (searchParams.profileId as string | undefined) || "",
    // A multi-city search from the stop builder: ?stops=Lisbon:3,Porto:2&suggest=1
    stops: parseStopsParam(searchParams.stops as string | undefined),
    suggest: searchParams.suggest === "1",
  }));
  const message = () => asked.message;
  const cityName = () => asked.cityName;
  const profileId = () => asked.profileId;
  const { isAuthenticated, user } = useAuth();
  const tracking = useTripTracking();
  const queryClient = useQueryClient();
  /** Lock and Best order, on a server that has them. */
  const stopOrderSupport = useStopOrderSupport();

  // The stream that a search on `/` started is still running on the service
  // singleton; if its session id is the one in the URL, render it as it
  // arrives instead of waiting for sessionStorage or the server.
  const live = useLiveSession(() => searchParams.sessionId as string | undefined);
  const [boundLive, setBoundLive] = createSignal(false);
  // Set once a finished live run has been handed to the server fetch below.
  let hydratedAfterLive = false;

  // This page's own search runs on that same service (useStreamedRpc), so it
  // keeps going when you leave and RunWatcher tells you how it ended. The
  // moment the server names it, put it in the URL — RunWatcher then knows you
  // are on its page, and a reload or Open from a toast restores it — and
  // render it from the live store like any other run. A `start` that lands
  // after you left must not touch the URL of wherever you are now.
  const stopsParam = () => asked.stops;
  const suggestOrder = () => asked.suggest;
  const { store, connect, setStore } = useStreamedRpc(
    message,
    cityName,
    profileId,
    {
      onStart: (sessionId) => {
        if (!mounted) return;
        props.adopt(sessionId);
        setSearchParams({ sessionId }, { replace: true });
        hydratedAfterLive = false;
        setBoundLive(true);
      },
    },
    stopsParam,
    suggestOrder,
  );

  // Mutation hook for bookmarking
  const saveItineraryMutation = useSaveItineraryMutation();
  const subscriptionQuery = useUserSubscription(() => isAuthenticated());
  const isPro = createMemo(() => canUsePro(subscriptionQuery.data?.plan));
  const [savedOffline, setSavedOffline] = createSignal(false);
  // Trip Kit persistent state — restored from IndexedDB on mount.
  const [tripStartDate, setTripStartDate] = createSignal<string | undefined>(undefined);
  const [stopNotes, setStopNotes] = createSignal<Record<string, string>>({});
  const [stopOrder, setStopOrder] = createSignal<string[]>([]);
  // isPro is derived from a query, so "not loaded yet" and "genuinely free"
  // both read as false. The trip kit needs to tell them apart: exporting on the
  // first reading silently handed a Pro account a Day-1 file.
  const planState = createMemo<"loading" | "known" | "unknown">(() => {
    if (!isAuthenticated()) return "known";
    if (subscriptionQuery.isPending || subscriptionQuery.isLoading) return "loading";
    if (subscriptionQuery.isError || subscriptionQuery.data === undefined) return "unknown";
    return "known";
  });

  const restoreFromSessionStorage = (sessionIdFromUrl: string): boolean => {
    const completedSession = sessionStorage.getItem("completedStreamingSession");
    if (completedSession) {
      try {
        const parsed = JSON.parse(completedSession);
        const parsedData = parsed.data || parsed;
        const normalized = normalizeItineraryPayload(parsedData);
        // Both conditions, and content is one of them: a session id that
        // matches but carries nothing must fall through to hydration rather
        // than being treated as restored.
        if (
          normalized &&
          (parsed.sessionId === sessionIdFromUrl || parsedData?.session_id === sessionIdFromUrl)
        ) {
          setStore((d) => {
            assignMerged(d, "data", normalized);
          });
          return true;
        }
      } catch (e) {
        console.warn("Failed to parse completed streaming session:", e);
      }
    }

    // One envelope per run in flight; readActiveSession picks this page's.
    const activeSession = readActiveSession(sessionIdFromUrl);
    if (activeSession?.data) {
      const normalizedActive = normalizeItineraryPayload(activeSession.data);
      if (normalizedActive) {
        setStore((d) => {
          assignMerged(d, "data", normalizedActive);
        });
        return true;
      }
    }

    const storedSession = normalizeItineraryPayload(getStoredSession(sessionIdFromUrl));
    if (storedSession) {
      setStore((d) => {
        assignMerged(d, "data", storedSession);
      });
      return true;
    }

    return false;
  };

  /**
   * Ask the server for the itinerary this session saved.
   *
   * Returns whether it found one, and no longer decides what an empty result
   * means. A session with nothing saved is not necessarily an error — when the
   * original query is still in the URL it is a reason to re-run the search —
   * so the caller owns that choice. See restoreOrHydrateSession.
   */
  const hydrateFromServer = async (sessionIdFromUrl: string): Promise<boolean> => {
    setStore((d) => {
      d.error = null;
      d.isLoading = true;
    });

    try {
      const itinerary = await getChatSession(sessionIdFromUrl);
      if (!itinerary || stopsFromCityResponse(itinerary).stops.length === 0) {
        return false;
      }

      const normalizedData = normalizeItineraryPayload(itinerary);
      // Stops but nothing to show them from would leave the page on its
      // skeleton for good; let the caller fall through instead.
      if (!normalizedData) return false;
      setStore((d) => {
        assignMerged(d, "data", normalizedData);
      });
      persistCompletedSession(sessionIdFromUrl, normalizedData);
      return true;
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : "Could not load your itinerary. Please try again.";
      setStore((d) => {
        d.error = new Error(errorMessage);
      });
      return true;
    } finally {
      setStore((d) => {
        d.isLoading = false;
      });
    }
  };

  // The copy saved on this device. Before the server: it is what the person
  // chose to keep, it answers instantly, and it is the only source with no
  // network. Until this existed the copy was written and never read back, so
  // a saved itinerary opened offline showed "could not load".
  const restoreFromDevice = async (sessionIdFromUrl: string): Promise<boolean> => {
    try {
      const saved = await getOfflineItinerary(sessionIdFromUrl);
      if (saved && isMultiPayload(saved.payload)) {
        // A multi-city trip: every city's result was kept, so it opens whole.
        const multi = saved.payload;
        const first = multi.stops[0]?.data;
        setStore((d) => {
          assignMerged(d, "route", multi.route);
          d.stops = multi.stops;
          if (first) assignMerged(d, "data", normalizeItineraryPayload(first) ?? (first as any));
        });
        setSavedOffline(true);
        // Restore Trip Kit meta
        if (saved.tripStartDate) setTripStartDate(saved.tripStartDate);
        if (saved.stopNotes) setStopNotes(saved.stopNotes);
        if (saved.stopOrder) setStopOrder(saved.stopOrder);
        return true;
      }
      const normalized = saved ? normalizeItineraryPayload(saved.payload) : null;
      if (!normalized || !hasItineraryContent(normalized)) return false;
      setStore((d) => {
        assignMerged(d, "data", normalized);
      });
      setSavedOffline(true);
      // Restore Trip Kit meta
      if (saved!.tripStartDate) setTripStartDate(saved!.tripStartDate);
      if (saved!.stopNotes) setStopNotes(saved!.stopNotes);
      if (saved!.stopOrder) setStopOrder(saved!.stopOrder);
      return true;
    } catch (e) {
      console.warn("Could not read the offline copy:", e);
      return false;
    }
  };

  // A multi-city trip saved to the account: its cities come from the trip,
  // and each city's result from that city's own session.
  const restoreFromTrip = async (tripId: string): Promise<boolean> => {
    try {
      const trip = await fetchTrip(tripId);
      if ((trip.cities?.length ?? 0) < 2) return false;
      const { route: r, stops } = routeFromTrip(trip);
      setStore((d) => {
        d.isLoading = true;
      });
      const loaded = await Promise.all(
        stops.map(async (st) => {
          if (!st.sessionId) return { ...st, error: "This city's plan is no longer available." };
          try {
            const res = await getChatSession(st.sessionId);
            return { ...st, data: res ? (normalizeItineraryPayload(res) ?? (res as any)) : null };
          } catch {
            return { ...st, error: "Could not load this city's plan." };
          }
        }),
      );
      const first = loaded.find((st) => st.data)?.data;
      setStore((d) => {
        assignMerged(d, "route", { ...r, tripId });
        d.stops = loaded;
        if (first) assignMerged(d, "data", first);
        d.tripId = tripId;
      });
      return true;
    } catch (e) {
      console.warn("Could not reopen the trip:", e);
      return false;
    } finally {
      setStore((d) => {
        d.isLoading = false;
      });
    }
  };

  const restoreOrHydrateSession = async (sessionIdFromUrl: string) => {
    if (restoreFromSessionStorage(sessionIdFromUrl)) {
      return;
    }
    if (await restoreFromDevice(sessionIdFromUrl)) {
      return;
    }
    const tripIdFromUrl = searchParams.tripId as string | undefined;
    if (tripIdFromUrl && (await restoreFromTrip(tripIdFromUrl))) {
      return;
    }
    if (await hydrateFromServer(sessionIdFromUrl)) {
      return;
    }

    // The session saved nothing. Re-run the search when the URL still says what
    // was asked.
    //
    // /hotels, /restaurants and /activities have always fallen through to the
    // query here; this route stopped at "this session has no saved itinerary
    // yet" instead. That gap became visible when /recents started linking here:
    // the completed-session store holds exactly one session, so every row but
    // the most recent one in this tab restored nothing and dead-ended — a
    // history page where almost none of the history opened.
    //
    // Repeating an identical prompt is close to free: the generation cache
    // serves it from Postgres without a provider call.
    if (message().trim() && cityName().trim()) {
      void connect();
      return;
    }

    setStore((d) => {
      d.error = new Error("This session has no saved itinerary yet. Try starting a new search.");
    });
  };

  // Connect on mount - but only if we don't already have data from navigation
  // Mirror the live stream into the page store. Partial payloads are the
  // point here — city data before stops, stops before photos — so the content
  // guard only applies once the stream has finished.
  //
  // A run that finished with no data listed was resumed after the server's
  // buffer was gone (load_from_session): the result is not in the store, so
  // load it from the server, once. Only if that finds nothing is it an error.
  createEffect(
    () =>
      boundLive()
        ? {
            data: live.data(),
            phase: live.phase(),
            err: live.error(),
            sessionId: searchParams.sessionId as string | undefined,
          }
        : undefined,
    (snap) => {
      if (!snap) return;
      const { data, phase, err, sessionId } = snap;
      const next = data ? (normalizeItineraryPayload(data) ?? (data as any)) : undefined;
      // Checked on the draft: the store itself does not show this write
      // until the flush.
      let hasContent = false;
      setStore((d) => {
        if (next) assignMerged(d, "data", next);
        d.isLoading = phase === "connecting" || phase === "streaming";
        if (err) d.error = new Error(err);
        hasContent = hasItineraryContent(d.data);
      });
      if (phase === "complete" && (!next || !hasContent)) {
        if (hydratedAfterLive || !sessionId) return;
        hydratedAfterLive = true;
        void hydrateFromServer(sessionId).then((found) => {
          if (!found && !hasItineraryContent(store.data)) {
            setStore((d) => {
              d.error = new Error("This search finished without an itinerary. Try a new search.");
            });
          }
        });
      }
    },
  );

  onSettled(() => {
    const sessionIdFromUrl = searchParams.sessionId as string;

    // Check if this itinerary is already saved offline
    if (sessionIdFromUrl) {
      void getOfflineItinerary(sessionIdFromUrl).then((existing) => {
        if (existing) setSavedOffline(true);
      });
    }

    if (sessionIdFromUrl) {
      // Live (or resumable after a reload) → bind; otherwise the stored /
      // server copies as before. A listed run that failed is not something
      // to bind to either, the same guard the list routes carry.
      if (resumeLiveSession(sessionIdFromUrl) && live.phase() !== "error") {
        setBoundLive(true);
        setStore((d) => {
          d.isLoading = true;
        });
        return;
      }
      void restoreOrHydrateSession(sessionIdFromUrl);
      return;
    }

    // No session and no query. Previously message/cityName defaulted to
    // "Show me an itinerary"/"London" and this streamed a generic London
    // itinerary — spending a request and showing the wrong city to somebody
    // who asked about somewhere else. Say what is missing instead.
    if (!message().trim() || !cityName().trim()) {
      setStore((d) => {
        d.error = new Error(
          "Tell Lugarly where you're going and we'll plot it. Try a search to start.",
        );
      });
      return;
    }

    void connect();
  });

  // --- Multi-city ------------------------------------------------------
  // A multi-city run is one result per city. The page's views all read
  // viewData(): the chosen city's result, or — on "All days" — every city in
  // one response with its days numbered across the trip.
  const route = createMemo(() => (boundLive() ? live.route() : null) ?? store.route);
  const cityStops = createMemo(() => {
    const fromLive = boundLive() ? live.stops() : [];
    return fromLive.length > 0 ? fromLive : store.stops;
  });
  const isMulti = createMemo(() => cityStops().length >= 2);
  // Once the server has saved the trip, name it in the URL: a reload then
  // reopens every city rather than the first city's session alone.
  createEffect(
    () => tripIdToAdopt(searchParams.tripId as string | undefined, route()?.tripId),
    (tripId) => {
      if (tripId && mounted) setSearchParams({ tripId }, { replace: true });
    },
  );
  const [activeStop, setActiveStop] = createSignal<number | "all">("all");
  const activeCity = createMemo(() => {
    const a = activeStop();
    return a === "all" ? undefined : cityStops().find((s) => s.index === a);
  });
  const viewData = createMemo<any>(() => {
    if (!isMulti()) return store.data;
    const city = activeCity();
    if (city) return tripWideResponse(city);
    return mergedResponse(cityStops()) ?? store.data;
  });

  const itineraryData = createMemo(() => viewData()?.itinerary_response);
  // The typical gastronomy of each city on screen: the chosen city's, or on
  // "All days" of a multi-city trip one section per city, in trip order.
  const gastronomies = createMemo<CityGastronomy[]>(() => {
    const all =
      isMulti() && !activeCity()
        ? cityStops().map((s) => (s.data as { gastronomy?: CityGastronomy } | null)?.gastronomy)
        : [viewData()?.gastronomy as CityGastronomy | undefined];
    return all.filter(hasGastronomy);
  });
  const cityData = createMemo(() => viewData()?.general_city_data);

  // Structured text types out while the stream is live; restored sessions
  // show it whole. Nothing token-level is ever rendered.
  const typedDescription = useTypedText(
    () => cityData()?.description,
    () => boundLive() && live.isStreaming(),
  );
  const typedSummary = useTypedText(
    () => viewData()?.itinerary_response?.overall_description,
    () => boundLive() && live.isStreaming(),
  );
  const pointsOfInterest = createMemo(() => viewData()?.points_of_interest || []);

  // --- Editorial streaming model -------------------------------------
  // Derives the skeleton → enrichment shape from whatever the backend
  // has delivered so far. Works today with single-shot AiCityResponse;
  // swap in createItineraryStream().consumeSSE when the Go backend ships
  // true phased events — the view below does not change.
  const itineraryModel = createMemo(() => stopsFromCityResponse(viewData()));

  const streamPhase = createMemo<StreamPhase>(() => {
    if (store.error) return "error";
    if (store.isLoading && !viewData()) return "skeleton";
    const m = itineraryModel();
    if (!viewData() || m.stops.length === 0) return "skeleton";
    if (store.isLoading) return "enriching";
    return m.enrichedCount >= m.stops.length ? "done" : "enriching";
  });

  // --- The trip behind this itinerary --------------------------------
  // Every generation saves a trip. Once it is found, the trip is the truth
  // about which stops there are and in what order, and the list below is a
  // view of it: the generated cards, in the trip's order, plus whatever the
  // traveller has added since. Edits go to the trip, so /trips/:id, the
  // phone and a co-planner all see the same plan.
  //
  // Single-city only for now: the multi-city page draws one list per city and
  // stays as generated; its trip is edited from /trips/:id.
  let dateInFlight = false;
  let notesSeeded = false;
  let notesTouched = false;
  const tripProgressOn = useTripProgress();
  const tripView = createTripView({
    tripId: () => store.tripId || (searchParams.tripId as string | undefined) || undefined,
    sessionId: () =>
      (searchParams.sessionId as string | undefined) || store.data?.session_id || undefined,
    enabled: () =>
      isAuthenticated() && !isMulti() && !store.isLoading && itineraryModel().stops.length > 0,
    // Kept beside the device copy of the itinerary (when there is one), so a
    // saved itinerary opens offline in the order the traveller left it.
    onTrip: (trip) => {
      const id = (searchParams.sessionId as string | undefined) || store.data?.session_id;
      // On a server that tracks trips, what it holds wins over the device:
      // its start date, and its notes on the first load. Anywhere else the
      // device keeps its say. A date being sent, or notes already typed in
      // this tab, are never overwritten.
      const serverHolds = tracking() === "new" && !trip.owner;
      const startDate = serverHolds && !dateInFlight ? trip.startDate?.slice(0, 10) : undefined;
      if (startDate) setTripStartDate(startDate);
      if (serverHolds && !notesSeeded && !notesTouched) {
        notesSeeded = true;
        const notes = serverStopNotes(trip);
        if (Object.keys(notes).length > 0) setStopNotes((prev) => ({ ...prev, ...notes }));
      }
      if (id) {
        void updateItineraryMeta(id, {
          tripId: trip.id,
          tripSnapshot: trip,
          ...(startDate ? { tripStartDate: startDate } : {}),
        }).catch(() => {});
      }
    },
    deviceCopy: async () => {
      const id = (searchParams.sessionId as string | undefined) || store.data?.session_id;
      const saved = id ? await getOfflineItinerary(id) : undefined;
      return saved?.tripSnapshot as Trip | undefined;
    },
  });
  const tripMerged = createMemo(() => {
    const trip = tripView.trip();
    const shown = tripView.status() === "ready" || tripView.status() === "stale";
    if (!trip || !shown || isMulti()) return null;
    return mergeTripIntoStops(trip, itineraryModel().stops);
  });
  // --- The live day ---------------------------------------------------
  // Once the trip behind the itinerary is ready, the page is its day screen
  // (the same one /trips/:id opens on) and everything below is "Overview".
  // While the answer streams, with no trip, on a multi-city page and on a
  // device copy, the page stays as it was.
  //
  // Which view is shown lives in a signal, not the address: this page builds
  // its request from the query string.
  const screenFor = (picked: "day" | "overview" | undefined, opensOnDay: boolean) => {
    const trip = tripView.trip();
    return itineraryScreen({
      tripReady: !!trip && tripView.status() === "ready",
      days: trip?.days.length ?? 0,
      streaming: store.isLoading || (boundLive() && live.isStreaming()),
      multiCity: isMulti(),
      opensOnDay,
      picked,
    });
  };
  /** The trip, once the day screen is on offer at all. */
  const dayTrip = createMemo(() =>
    screenFor(undefined, false) === "page" ? undefined : tripView.trip(),
  );
  // What it opens on is decided once per trip: ticking a day's last stop
  // must not throw the traveller into Overview.
  const opening = createMemo((was: { id: string; dayId?: string } | undefined) => {
    const trip = dayTrip();
    if (!trip) return was;
    if (was?.id === trip.id) return was;
    return { id: trip.id, dayId: openingDayId(trip, new Date()) };
  });
  const [pickedView, setPickedView] = createSignal<"day" | "overview" | undefined>();
  const [pickedDayId, setPickedDayId] = createSignal<string | undefined>();
  const liveDayId = () => {
    const trip = dayTrip();
    if (!trip) return undefined;
    const picked = pickedDayId();
    if (picked && trip.days.some((d) => d.id === picked)) return picked;
    return opening()?.dayId ?? trip.days[0]?.id;
  };
  const showsDay = () => !!liveDayId() && screenFor(pickedView(), !!opening()?.dayId) === "day";

  const markStop = useMarkStop();
  /**
   * The day screen's saves go through the trip view, like every other edit
   * on this page: each waits for an edit in flight and is sent with the
   * version the view holds, so a reorder and an Overview edit cannot be sent
   * against different versions.
   */
  // What the search found besides the plan, every city's, for the day map.
  const loadSearchPlaces = () =>
    import("~/lib/liveday/day-places").then(({ placesFromCityResponse }) => {
      const seen = new Set<string>();
      return [store.data, ...store.stops.map((st) => st.data)]
        .flatMap((d) => placesFromCityResponse(d))
        .filter((p) => !seen.has(p.id) && Boolean(seen.add(p.id)));
    });

  const dayApi: LiveDayApi = {
    reorderStops: (input) =>
      tripView.send((t) => tripEdits.reorder({ ...input, baseVersion: t.version })),
    moveStop: (input) => tripView.send((t) => tripEdits.move({ ...input, baseVersion: t.version })),
    removeStop: (input) =>
      tripView.send((t) =>
        tripEdits.remove({ tripId: input.tripId, stopId: input.stopId, baseVersion: t.version }),
      ),
    addStop: (input) =>
      tripView.send((t) =>
        tripEdits.add({
          tripId: input.tripId,
          dayId: input.dayId,
          stop: { id: "", orderIndex: 0, notes: "", poiId: "", ...input.stop },
          baseVersion: t.version,
          afterStopId: input.afterStopId,
        }),
      ),
    fetchTrip: () => tripView.fresh(),
    // An Unimplemented answer means the server lost them: hide both at once.
    setStopLocked: async (input) => {
      try {
        return await tripView.send((t) => setStopLocked({ ...input, baseVersion: t.version }));
      } catch (err) {
        noteStopOrderUnimplemented(queryClient, err);
        throw err;
      }
    },
    suggestStopOrder: async (request) => {
      try {
        return await suggestStopOrder(request);
      } catch (err) {
        noteStopOrderUnimplemented(queryClient, err);
        throw err;
      }
    },
    markStop: async (input) => {
      const day = tripView.trip()?.days.find((d) => d.id === input.dayId);
      // A mutation holds the writes made in the same frame until it settles;
      // land the tick first so it shows while the call is in flight.
      flush();
      const res = await markStop.mutate({
        tripId: input.tripId,
        dayId: input.dayId,
        stopId: input.stopId,
        mark: input.status,
        markedAt: input.markedAt,
      });
      if (day) {
        toastForMark(res, {
          tripId: input.tripId,
          dayId: day.id,
          dayNumber: day.dayNumber,
          tripTitle: tripView.trip()?.title,
          progressOn: tripProgressOn(),
        });
      }
      // A tick may move the trip's version on; read it so the next reorder
      // is sent against the right one. A failed read keeps the trip shown.
      // Not while an edit is in flight: an older read must not land over it.
      if (!tripView.busy()) void tripView.refetch();
    },
    isConflict: isTripConflict,
  };

  // What the list, the map and Trip Kit draw: the trip's stops when there is
  // a trip, the generated ones until then (and for anyone signed out).
  const listStops = createMemo(() => tripMerged()?.stops ?? itineraryModel().stops);
  const listEnrichedCount = () =>
    tripMerged() ? listStops().filter((s) => s.enriched).length : itineraryModel().enrichedCount;

  // Which stop has "Eat nearby" open, and which day has "Add a place" open.
  // One of each at a time: they are panels in the list, not dialogs.
  const [eatFor, setEatFor] = createSignal<string | undefined>();
  const [addFor, setAddFor] = createSignal<string | undefined>();

  const handleRetryHydrate = () => {
    const sessionIdFromUrl = searchParams.sessionId as string;
    if (sessionIdFromUrl) {
      void hydrateFromServer(sessionIdFromUrl);
    }
  };

  const handleBackToDiscover = () => {
    navigate("/discover");
  };

  // General POIs that aren't part of the itinerary, as static cards.
  const extraStops = createMemo<ItineraryStop[]>(() => {
    if (!viewData()) return [];
    const general = stopsFromCityResponse({
      ...viewData(),
      itinerary_response: undefined,
    }).stops;
    if (!tripMerged()) {
      const itinNames = new Set(itineraryModel().stops.map((s) => s.name));
      return general.filter((s) => !itinNames.has(s.name));
    }
    // With a trip, "not on the itinerary" means not on the trip: a stop the
    // traveller removed drops down here rather than vanishing, and one they
    // added from here leaves.
    const onTrip = new Set(listStops().map((s) => normalizeName(s.name)));
    const seen = new Set<string>();
    return [...itineraryModel().stops, ...general].filter((s) => {
      const name = normalizeName(s.name);
      if (!name || onTrip.has(name) || seen.has(name)) return false;
      seen.add(name);
      return true;
    });
  });

  // Aggregate all POIs for the map
  const allPois = createMemo(() => {
    const itineraryPois = itineraryData()?.points_of_interest || [];
    const generalPois = pointsOfInterest();

    const poiMap = new Map<string, any>();

    [...itineraryPois, ...generalPois].forEach((poi) => {
      if (poi && poi.name) {
        // Normalize coordinates. The id is kept as the server sent it: the
        // detail modal loads PlaceFacts by it, and this used to overwrite it
        // with the name, so the facts request was made for "Tower Bridge"
        // and never found anything. The map keys selection by name on its
        // own (see mapPois), so nothing here needs the id to be the name.
        const lat = typeof poi.latitude === "string" ? parseFloat(poi.latitude) : poi.latitude;
        const lng = typeof poi.longitude === "string" ? parseFloat(poi.longitude) : poi.longitude;

        poiMap.set(poi.name, {
          ...poi,
          latitude: lat || 0,
          longitude: lng || 0,
        });
      }
    });

    return Array.from(poiMap.values());
  });

  // Fast name -> full POI lookup (full POIs carry address/description/etc.).
  const allByName = createMemo(() => {
    const m = new Map<string, any>();
    allPois().forEach((p) => m.set(p.name, p));
    return m;
  });

  // Map POIs in itinerary order, with day bucket + sequence number attached.
  // Itinerary stops first (numbered + day-coloured), then any extra POIs.
  // Live alerts for the destination.
  //
  // The same query LocalWeather runs, and TanStack dedupes on the key, so this
  // shares one fetch rather than making a second. It lives at route level
  // because the map needs the located alerts and the list needs all of them.
  const localContext = useLocalContext(
    () => cityData()?.center_latitude,
    () => cityData()?.center_longitude,
  );
  const alerts = () => localContext.data?.alerts ?? [];
  const locatedAlertCount = () => alerts().filter(isLocatedAlert).length;

  const mapPois = createMemo<POI[]>(() => {
    const byName = allByName();
    const out: POI[] = [];
    const seen = new Set<string>();

    listStops().forEach((s, i) => {
      const geo = byName.get(s.name);
      // A trip stop knows where it is; a generated one is placed by the POI
      // of the same name. A stop with neither has no pin.
      const latitude = s.latitude ?? geo?.latitude;
      const longitude = s.longitude ?? geo?.longitude;
      if (typeof latitude !== "number" || typeof longitude !== "number") return;
      if (latitude === 0 && longitude === 0) return;
      seen.add(s.name);
      out.push({
        id: s.name,
        name: s.name,
        category: s.category || geo?.category || "",
        latitude,
        longitude,
        day: dayOf(s, i),
        seq: i + 1,
        rating: s.rating ?? geo?.rating,
        timeToSpend: s.timeToSpend,
        budget: s.budget,
        priority: s.priority,
      });
    });

    extraStops().forEach((s) => {
      const geo = byName.get(s.name);
      if (!geo || seen.has(s.name)) return;
      seen.add(s.name);
      out.push({
        id: s.name,
        name: s.name,
        category: s.category || geo.category || "",
        latitude: geo.latitude,
        longitude: geo.longitude,
        seq: out.length + 1,
        rating: s.rating ?? geo.rating,
        timeToSpend: s.timeToSpend,
        budget: s.budget,
      });
    });

    return out;
  });

  // A trip already pinned to dates starts there, unless this itinerary has a
  // start of its own. Best effort: without it Trip Kit keeps its default.
  createEffect(
    () => store.tripId || (searchParams.tripId as string | undefined),
    (tripId) => {
      if (!tripId) return;
      void fetchTrip(tripId)
        .then((trip) => {
          if (tripStartDate()) return;
          const pinned = pinnedTripStart(trip.days, parseTripDate);
          if (pinned) setTripStartDate(pinned);
        })
        .catch(() => {});
    },
  );

  // Trip Kit stops: itinerary order + geo/address from full POI map.
  // If a saved stop order exists (from a previous session), reorder to match.
  const tripKitStops = createMemo<TripStop[]>(() => {
    const byName = allByName();
    const built = listStops().map((s, i) => {
      const geo = byName.get(s.name);
      return {
        name: s.name,
        latitude: s.latitude ?? (geo ? toNum(geo.latitude) : undefined),
        longitude: s.longitude ?? (geo ? toNum(geo.longitude) : undefined),
        address: s.address ?? geo?.address,
        category: s.category || geo?.category,
        blurb: s.blurb,
        timeToSpend: s.timeToSpend,
        day: dayOf(s, i),
      };
    });
    // A trip has its own order; the order kept on this device is from before.
    const order = tripMerged() ? [] : stopOrder();
    if (order.length === 0) return built;
    // Reorder to match saved order; stops not in the order list go to the end.
    const byStopName = new Map(built.map((s) => [s.name, s]));
    const ordered = order.map((n) => byStopName.get(n)).filter(Boolean) as TripStop[];
    const remainder = built.filter((s) => !order.includes(s.name));
    return [...ordered, ...remainder];
  });

  // Shared selection between list and map (keyed by POI name).
  const [selectedId, setSelectedId] = createSignal<string | undefined>(undefined);

  // Detail modal state.
  const [detailItem, setDetailItem] = createSignal<any>(null);
  const [detailOpen, setDetailOpen] = createSignal(false);

  const openDetail = (poi: POI) => {
    const full = allByName().get(poi.name) || poi;
    setDetailItem({
      type: "poi",
      id: full.id || full.placeId || full.place_id,
      name: full.name,
      city: cityData()?.city || cityName() || undefined,
      latitude: toNum(full.latitude),
      longitude: toNum(full.longitude),
      category: full.category,
      description_poi: full.description_poi || full.description,
      grounded: full.grounded,
      address: full.address,
      website: full.website,
      phone_number: full.phone_number,
      opening_hours: full.opening_hours,
      rating: full.rating,
      price_range: full.price_range || full.price_level,
      budget: full.budget,
      timeToSpend: full.time_to_spend || full.timeToSpend,
      priority: full.priority,
      distance: typeof full.distance === "number" && full.distance > 0 ? full.distance : undefined,
      tags: full.tags,
      image_credits: full.image_credits,
    });
    setDetailOpen(true);
  };

  const handleDownload = () => {
    const data = JSON.stringify(
      isMulti() ? { route: route(), stops: cityStops() } : store.data,
      null,
      2,
    );
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = isMulti()
      ? `trip-${cityStops()
          .map((st) => st.cityName)
          .join("-")}.json`
      : `itinerary-${cityName()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sharePayload = createMemo<SharePayload>(() => ({
    cityName: cityData()?.city || cityName() || "",
    title: itineraryModel().title || `${cityData()?.city || cityName()} Itinerary`,
    description: cityData()?.description,
    // The plan's own link when it has one a stranger can open, where the
    // preview shows the plan. Otherwise the Loci home, not this page: this
    // URL names a private session nobody else can open. Sharing never makes
    // a plan public; the link button beside it is where that is chosen.
    url: strangerLinkFor(tripView.trip()) ?? SHARE_HOME_URL,
    stopCount: listStops().length,
    stops: listStops().map((s, i) => ({ name: s.name, day: dayOf(s, i) })),
    // A multi-city trip writes its own text: its days grouped by city.
    ...(isMulti() && route() ? { text: multiShareText(route()!, cityStops()) } : {}),
  }));

  // Who can open this plan. Opened from the link button; once opened it
  // stays mounted so the dialog can close with its own motion.
  const [linkOpen, setLinkOpen] = createSignal(false);
  const [linkAsked, setLinkAsked] = createSignal(false);
  createEffect(
    () => linkOpen(),
    (open) => {
      if (open) setLinkAsked(true);
    },
  );

  const [saving, setSaving] = createSignal(false);
  const [saveStatus, setSaveStatus] = createSignal("");
  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  const showStatus = (text: string) => {
    setSaveStatus(text);
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => setSaveStatus(""), 4000);
  };

  // A device copy a Save just wrote and kept holds nothing the server lacks:
  // mark it for this account so the one-time reconcile leaves it alone.
  const markReconciledHere = async (id: string) => {
    const userId = user()?.id;
    if (userId) await markItineraryReconciled(id, userId);
  };

  // A multi-city trip is already in the account as its parent trip, so Save
  // keeps the whole thing — route and every city — on this device, keyed on
  // the first city's session (the one its URL names).
  const saveMultiCity = async () => {
    const stops = cityStops();
    const r = route();
    const id = stops[0]?.sessionId;
    if (!id || !r || !stops.some((st) => st.data)) {
      showStatus("Nothing to save yet");
      return;
    }
    const names = stops.map((st) => st.cityName).join(" + ");
    setSaving(true);
    try {
      const outcome = await saveMultiCityTrip({
        signedIn: isAuthenticated(),
        tracking: tracking(),
        tripId: r.tripId,
        loadTrip: fetchTrip,
        saveDevice: (recordTripId) =>
          saveItineraryOffline({
            id,
            cityName: names,
            title: names,
            description: r.outline,
            payload: { kind: "multi", route: r, stops: stops.map((st) => ({ ...st })) },
            stopCount: stops.reduce(
              (n, st) =>
                n + (tripWideResponse(st)?.itinerary_response?.points_of_interest?.length ?? 0),
              0,
            ),
            savedAt: new Date().toISOString(),
            sourceUrl:
              typeof window !== "undefined"
                ? `${window.location.origin}/itinerary?sessionId=${encodeURIComponent(id)}${r.tripId ? `&tripId=${encodeURIComponent(r.tripId)}` : ""}`
                : "",
            tripId: recordTripId,
          }),
        setKept: async (tripId) => {
          await tripTracking.setKept(tripId, true);
          void queryClient.invalidateQueries({ queryKey: tripKeys.list() });
        },
        onUnimplemented: (err) => noteTripTrackingUnimplemented(queryClient, err),
        hasCopy: () => getOfflineItinerary(id).then(Boolean),
        markReconciled: () => markReconciledHere(id),
      });
      setSavedOffline(true);
      if (outcome === "failed") {
        showStatus("Saved on this device · account sync failed");
        return;
      }
      showStatus(
        outcome === "synced"
          ? "Saved to your trips and on this device"
          : r.tripId && isAuthenticated()
            ? "Saved on this device · also in your trips"
            : "Saved on this device",
      );
    } catch (error) {
      console.error("Failed to save on this device:", error);
      showStatus("Could not save on this device");
    } finally {
      setSaving(false);
    }
  };

  // One Save. The device copy is the point — it is what makes the itinerary
  // One Save. The device copy is the point — it is what makes the itinerary
  // open with no network — so it is written first and counts as success on
  // its own. The account bookmark follows when signed in; the server keeps
  // title, city and session id; on a server that tracks trips the trip is kept
  // as well. A failure there is reported, not treated as losing the save.
  const handleSave = async () => {
    if (isMulti()) return saveMultiCity();
    const sessionId = (searchParams.sessionId as string | undefined) || store.data?.session_id;
    const city = cityData();
    if (!sessionId || !store.data || !hasItineraryContent(store.data)) {
      showStatus("Nothing to save yet");
      return;
    }
    const title = itineraryModel().title || `${city?.city || cityName()} Itinerary`;
    setSaving(true);
    // Read before the write below: only a copy this Save creates is marked
    // reconciled once the trip is kept. An unreadable store counts as a copy.
    const hadCopy = await getOfflineItinerary(sessionId)
      .then(Boolean)
      .catch(() => true);
    try {
      await saveItineraryOffline({
        id: sessionId,
        cityName: city?.city || cityName() || "Unknown",
        title,
        description: city?.description,
        payload: store.data,
        stopCount: itineraryModel().stops.length,
        savedAt: new Date().toISOString(),
        sourceUrl: typeof window !== "undefined" ? window.location.href : "",
        // Persist Trip Kit meta alongside the payload so they round-trip together.
        tripStartDate: tripStartDate(),
        stopNotes: stopNotes(),
        stopOrder: tripKitStops().map((s) => s.name),
        tripId: tripView.trip()?.id,
        tripSnapshot: tripView.trip(),
      });
      setSavedOffline(true);
    } catch (error) {
      console.error("Failed to save on this device:", error);
      showStatus("Could not save on this device");
      setSaving(false);
      return;
    }

    if (!isAuthenticated() || !city?.city) {
      showStatus("Saved on this device");
      setSaving(false);
      return;
    }
    // Land these before the mutation starts: a mutation holds the writes made
    // in its own frame until it settles.
    flush();
    try {
      const { kept } = await saveToAccount({
        signedIn: true,
        tracking: tracking(),
        trip: tripView.trip(),
        sessionId,
        lookup: async () => {
          const found = await fetchTripForSession(sessionId);
          if (found) tripView.adopt(found);
          return found;
        },
        keep: () => tripView.keep(),
        bookmark: (withSession) =>
          saveItineraryMutation.mutate(
            bookmarkRequest(
              {
                primary_city_name: city.city,
                title,
                description: city.description || `Itinerary for ${city.city}`,
                tags: [],
                is_public: false,
              },
              sessionId,
              withSession,
            ),
          ),
        onUnimplemented: (err) => noteTripTrackingUnimplemented(queryClient, err),
        copyIsNew: !hadCopy,
        markReconciled: () => markReconciledHere(sessionId),
      });
      showStatus(
        kept
          ? "Saved to your trips and on this device"
          : "Saved on this device and to your account",
      );
    } catch (error) {
      console.error("Failed to save to your account:", error);
      showStatus("Saved on this device · account sync failed");
    } finally {
      setSaving(false);
    }
  };

  // --- Per-stop and per-day controls ----------------------------------
  const cityOf = (stop: ItineraryStop) => stop.cityName || cityData()?.city || cityName() || "";

  // Where a stop is: its own position on a trip, else the generated POI of
  // the same name. Undefined when neither knows.
  const coordsOf = (stop: ItineraryStop) => {
    const geo = allByName().get(stop.name);
    const latitude = stop.latitude ?? (geo ? toNum(geo.latitude) : undefined);
    const longitude = stop.longitude ?? (geo ? toNum(geo.longitude) : undefined);
    const placed =
      typeof latitude === "number" &&
      typeof longitude === "number" &&
      (latitude !== 0 || longitude !== 0);
    return placed ? { latitude, longitude } : undefined;
  };

  const editableStop = (stop: ItineraryStop) => tripView.canEdit() && Boolean(stop.tripStopId);

  const stopFooter = (stop: ItineraryStop, placement: StopPlacement) => {
    const eatKey = stop.tripStopId || stop.key;
    return (
      <>
        <StopActions
          stopName={stop.name}
          mapsHref={buildGooglePlaceUrl({ name: stop.name, city: cityOf(stop) })}
          onMapsOpen={() =>
            capture("itinerary_google_link_opened", { has_trip: Boolean(tripMerged()) })
          }
          onEatNearby={() => setEatFor((open) => (open === eatKey ? undefined : eatKey))}
          eatNearbyOpen={eatFor() === eatKey}
          editable={editableStop(stop)}
          busy={tripView.busy()}
          isFirst={placement.isFirst}
          isLast={placement.isLast}
          otherDays={tripMerged()?.days.filter((d) => d.dayId !== stop.tripDayId)}
          onNudge={(direction) => {
            void tripView.nudge(stop.tripStopId!, direction).then((ok) => {
              if (ok) capture("itinerary_stop_edited", { action: "move" });
            });
          }}
          onMoveToDay={(dayId) => {
            void tripView.moveToDay(stop.tripStopId!, dayId).then((ok) => {
              if (ok) capture("itinerary_stop_edited", { action: "move_day" });
            });
          }}
          onRemove={() => {
            void tripView.remove(stop.tripStopId!).then((ok) => {
              if (ok) capture("itinerary_stop_edited", { action: "remove" });
            });
          }}
        />
        <Show when={eatFor() === eatKey}>
          <Loading>
            <EatNearbyPanel
              stopName={stop.name}
              cityName={cityOf(stop)}
              latitude={coordsOf(stop)?.latitude}
              longitude={coordsOf(stop)?.longitude}
              onTrip={listStops().map((s) => ({ poiId: s.placeId, name: s.name }))}
              busy={tripView.busy()}
              addHint={isAuthenticated() ? undefined : "Sign in to add places to this itinerary."}
              onAdd={
                editableStop(stop)
                  ? (place) => {
                      void tripView
                        .add(
                          stop.tripDayId!,
                          {
                            name: place.name,
                            poiId: place.id || undefined,
                            latitude: place.latitude,
                            longitude: place.longitude,
                            address: place.address,
                          },
                          stop.tripStopId,
                        )
                        .then((ok) => {
                          if (!ok) return;
                          capture("itinerary_stop_added", {
                            method: "eat_nearby",
                            known_place: true,
                          });
                          setEatFor(undefined);
                        });
                    }
                  : undefined
              }
              onClose={() => setEatFor(undefined)}
            />
          </Loading>
        </Show>
      </>
    );
  };

  // What the page's chat needs of the trip. Only once it may be edited here:
  // until then a message keeps regenerating the itinerary, as before.
  const chatTrip = createMemo(() => {
    const trip = tripView.trip();
    return trip && tripView.canEdit() ? { id: trip.id, version: trip.version } : undefined;
  });

  // Generated places that are not on the trip, with where they are, for the
  // per-day suggestions.
  const suggestionExtras = createMemo(() =>
    extraStops().map((s) => {
      const at = coordsOf(s);
      return {
        id: s.placeId,
        name: s.name,
        category: s.category,
        rating: s.rating,
        latitude: at?.latitude,
        longitude: at?.longitude,
      };
    }),
  );

  // How each day begins from the stay in its city, when the trip has one.
  const dayStarts = createDayStarts(() => tripView.trip());
  const dayHeader = (day: ItineraryDayMeta) => (
    <Show when={dayStarts()[day.dayId]}>
      {(start) => <DayStartLine start={start()} source="itinerary" />}
    </Show>
  );

  const dayFooter = (day: ItineraryDayMeta) => (
    <Show when={tripView.canEdit()}>
      <Loading>
        <DaySuggestions
          dayLabel={day.label}
          centroid={dayCentroid(
            listStops()
              .filter((s) => s.day === day.day)
              .map((s) => coordsOf(s) ?? {}),
          )}
          onTrip={listStops().map((s) => s.name)}
          onTripAt={listStops().map((s) => coordsOf(s) ?? {})}
          extras={suggestionExtras()}
          busy={tripView.busy()}
          onAdd={(place) => {
            void tripView
              .add(day.dayId, {
                name: place.name,
                poiId: place.id || undefined,
                latitude: place.latitude,
                longitude: place.longitude,
                address: place.address,
              })
              .then((ok) => {
                if (ok) {
                  capture("itinerary_stop_added", {
                    method: "suggestion",
                    known_place: Boolean(place.id),
                    source: place.source,
                  });
                }
              });
          }}
        />
      </Loading>
      <Show
        when={addFor() === day.dayId}
        fallback={
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setAddFor(day.dayId)}
          >
            <Plus class="h-4 w-4" />
            Add a place to {day.label}
          </button>
        }
      >
        <Loading>
          <AddPlacePanel
            dayLabel={day.label}
            cityName={day.cityName || cityData()?.city || cityName() || undefined}
            busy={tripView.busy()}
            // eslint-disable-next-line solid/reactivity -- an event callback prop: it runs on the event, not as a tracked scope
            onAdd={async (stop, method, knownPlace) => {
              const ok = await tripView.add(day.dayId, stop);
              if (ok) capture("itinerary_stop_added", { method, known_place: knownPlace });
              return ok;
            }}
            onClose={() => setAddFor(undefined)}
          />
        </Loading>
      </Show>
    </Show>
  );

  // Map Content
  // Memos of their own, not conditions written into the props: the map reads
  // its centre and zoom for the first time while it is being made, where the memo a
  // condition in JSX compiles to may not be created (dev builds refuse).
  const mapCenter = createMemo((): [number, number] =>
    isMulti()
      ? mapView(
          mapPois().map((p) => ({
            latitude: toNum(p.latitude),
            longitude: toNum(p.longitude),
          })),
        ).center
      : [toNum(mapPois()[0]?.longitude), toNum(mapPois()[0]?.latitude)],
  );
  const mapZoom = createMemo(() =>
    isMulti()
      ? mapView(
          mapPois().map((p) => ({
            latitude: toNum(p.latitude),
            longitude: toNum(p.longitude),
          })),
        ).zoom
      : 12,
  );

  const MapContent = (
    <div class="h-full w-full bg-muted relative">
      <Show
        // Only while Overview is on screen. Under the day its box has no
        // size, and a map made or refitted there frames nothing: it came
        // back flat and zoomed far out. It is made afresh on each return.
        when={!showsDay() && mapPois().length > 0}
        fallback={
          <div class="h-full w-full flex items-center justify-center text-muted-foreground p-4 text-center">
            {store.isLoading
              ? "Loading map data..."
              : store.error
                ? "Could not load itinerary map"
                : "No items to display on map"}
          </div>
        }
      >
        <MapComponent
          center={mapCenter()}
          pointsOfInterest={mapPois()}
          zoom={mapZoom()}
          selectedId={selectedId()}
          onSelect={(poi) => setSelectedId(poi.name)}
          onActivate={(poi) => openDetail(poi)}
          alerts={alerts()}
          showAlerts={layers().alerts}
          showStops={layers().stops}
          showRoutes={layers().routes}
          cinematic
          fullBleed
        />
      </Show>

      {/* Bottom-left so it clears the ActionToolbar top-left and Mapbox's own
          controls top-right. pointer-events-none on the wrapper keeps the map
          pannable everywhere the panel is not. */}
      <div class="pointer-events-none absolute bottom-4 left-4 z-10">
        <LayerLegend value={layers()} onChange={setLayers} alertCount={locatedAlertCount()} />
      </div>

      {/* Floating Action Toolbar on Map (Desktop only maybe? No, let's put it on top of map) */}
      <div class="absolute top-4 left-4 z-10">
        <ActionToolbar
          onDownload={handleDownload}
          onSave={() => void handleSave()}
          isSaved={isSavedState({ savedOffline: savedOffline(), trip: tripView.trip() })}
          savedLabel={savedLabel({ savedOffline: savedOffline() })}
          saving={saving()}
          status={saveStatus()}
          sharePayload={sharePayload()}
          onLinkSettings={tripView.canEdit() ? () => setLinkOpen(true) : undefined}
          hasLink={Boolean(strangerLinkFor(tripView.trip()))}
        />
      </div>
    </div>
  );

  // List Content — editorial streaming itinerary
  const ListContent = (
    <div class="h-full overflow-y-auto px-4 py-6 md:px-8 bg-background">
      <div class="max-w-3xl mx-auto pb-24">
        <Show when={dayTrip() && liveDayId()}>
          <TripViewSwitch class="mb-4" onDay={() => setPickedView("day")} />
        </Show>
        <Show
          when={!store.error || store.data}
          fallback={
            <div class="mt-8 space-y-4">
              {/* The shared failure card: it knows a quota error from a
                  transient one and routes the first to /pricing, where a
                  plain "Try again" would only spend another request. */}
              <StreamErrorCard
                error={store.error?.message ?? ""}
                title="Couldn't build this itinerary"
                onRetry={() => connect()}
              />
              <a href="/chat" class="block text-center text-sm text-primary hover:underline">
                Ask Lugarly in chat instead
              </a>
            </div>
          }
        >
          <Show when={isMulti()}>
            <div class="mb-5 space-y-2">
              <StopSwitcher
                stops={cityStops()}
                active={activeStop()}
                onSelect={setActiveStop}
                showAll
              />
              <Show when={route()?.outline}>
                <p class="text-sm text-muted-foreground">{route()!.outline}</p>
              </Show>
              <Show when={(route()?.dropped.length ?? 0) > 0}>
                <p class="text-xs text-muted-foreground">
                  Left out:{" "}
                  {route()!
                    .dropped.map((d) => `${d.cityName} (${d.reason})`)
                    .join("; ")}
                </p>
              </Show>
            </div>
          </Show>

          <CityInfoHeader
            cityData={cityData()}
            isLoading={store.isLoading && !cityData()}
            description={typedDescription()}
          />

          <Show when={cityData()?.city}>
            {(city) => (
              <div class="mt-3">
                <FindFlightsButton
                  source="itinerary"
                  city={city()}
                  lat={cityData()?.center_latitude}
                  lon={cityData()?.center_longitude}
                />
              </div>
            )}
          </Show>

          <Show when={cityData()?.center_latitude}>
            <div class="mt-3 space-y-3">
              <LocalWeather
                latitude={cityData()?.center_latitude}
                longitude={cityData()?.center_longitude}
              />
              {/* Coordinates, not cityData().country — that field is
                  LLM-generated prose, and the server resolves a currency from
                  a position far more reliably than from a name. */}
              <TripMoney
                latitude={cityData()?.center_latitude}
                longitude={cityData()?.center_longitude}
              />
            </div>
          </Show>

          <Show
            when={isMulti() && activeStop() === "all"}
            fallback={
              <Show
                when={activeCity()?.error}
                fallback={
                  <ItineraryStreamView
                    phase={streamPhase()}
                    title={itineraryModel().title}
                    summary={typedSummary() || itineraryModel().summary}
                    stops={listStops()}
                    enrichedCount={listEnrichedCount()}
                    days={tripMerged()?.days}
                    stopFooter={stopFooter}
                    dayHeader={dayHeader}
                    dayFooter={dayFooter}
                    error={store.error?.message}
                    onRetry={searchParams.sessionId ? handleRetryHydrate : undefined}
                    onBack={searchParams.sessionId ? handleBackToDiscover : undefined}
                    stopsPerDay={STOPS_PER_DAY}
                    selectedKey={selectedId()}
                    onStopClick={(stop) => setSelectedId(stop.name)}
                    accessibleRoutes={viewData()?.accessible_routes}
                  />
                }
              >
                <StreamErrorCard
                  error={activeCity()!.error!}
                  title={`Couldn't plan ${activeCity()!.cityName}`}
                  onRetry={() =>
                    navigate(
                      `/itinerary?message=${encodeURIComponent(message() || "trip")}&cityName=${encodeURIComponent(activeCity()!.cityName)}`,
                    )
                  }
                />
              </Show>
            }
          >
            {/* Every day of the trip, city by city, with the move between them. */}
            <For each={cityStops()}>
              {(stop) => {
                const model = createMemo(() =>
                  stopsFromCityResponse(tripWideResponse(stop) as any),
                );
                const leg = () =>
                  route()?.legs.find(
                    (l) =>
                      l.fromName === stop.cityName &&
                      l.afterDay === stop.dayNumbers[stop.dayNumbers.length - 1],
                  );
                return (
                  <section class="mb-6">
                    <SectionHeader
                      title={stop.cityName}
                      subtitle={`Day ${stop.dayNumbers[0]}${stop.dayNumbers.length > 1 ? `–${stop.dayNumbers[stop.dayNumbers.length - 1]}` : ""}`}
                    />
                    <Show
                      when={!stop.error}
                      fallback={<p class="text-sm text-muted-foreground">{stop.error}</p>}
                    >
                      <ItineraryStreamView
                        phase={
                          model().stops.length === 0 ? "skeleton" : stop.done ? "done" : "enriching"
                        }
                        title={model().title}
                        summary={model().summary}
                        stops={model().stops}
                        enrichedCount={model().enrichedCount}
                        stopsPerDay={STOPS_PER_DAY}
                        selectedKey={selectedId()}
                        onStopClick={(s) => setSelectedId(s.name)}
                        accessibleRoutes={tripWideResponse(stop)?.accessible_routes}
                      />
                    </Show>
                    <Show when={leg()}>
                      <LegRow leg={leg()!} />
                    </Show>
                  </section>
                );
              }}
            </For>
          </Show>

          <TripKit
            title={itineraryModel().title}
            cityName={cityName()}
            summary={itineraryModel().summary}
            stops={tripKitStops()}
            isPro={isPro()}
            planState={planState()}
            visible={
              streamPhase() === "done" || (itineraryModel().stops.length > 0 && !store.isLoading)
            }
            stopsPerDay={STOPS_PER_DAY}
            isSaved={isSavedState({ savedOffline: savedOffline(), trip: tripView.trip() })}
            savedLabel={savedLabel({ savedOffline: savedOffline() })}
            startDate={tripStartDate()}
            onStartDateChange={(d) => {
              setTripStartDate(d);
              const sessionId =
                (searchParams.sessionId as string | undefined) || store.data?.session_id;
              if (sessionId) void updateItineraryMeta(sessionId, { tripStartDate: d });
            }}
            onStartDateCommit={(d) => {
              if (tracking() !== "new") return;
              dateInFlight = true;
              void tripView.setStartDate(d).finally(() => {
                dateInFlight = false;
              });
            }}
            onStopNoteCommit={(name, note) =>
              tracking() === "new" ? tripView.setNote(name, note) : true
            }
            stopNotes={stopNotes()}
            onStopNotesChange={(notes) => {
              notesTouched = true;
              setStopNotes(notes);
              const sessionId =
                (searchParams.sessionId as string | undefined) || store.data?.session_id;
              if (sessionId) void updateItineraryMeta(sessionId, { stopNotes: notes });
            }}
          />

          <Show when={!isAuthenticated() && !isMulti() && streamPhase() === "done"}>
            <p class="mt-4 text-sm text-muted-foreground">
              <a href="/auth/signin" class="font-medium text-primary hover:underline">
                Sign in
              </a>{" "}
              to add, move or remove stops.
            </p>
          </Show>

          <Show when={tripView.status() === "stale"}>
            <p class="mt-4 text-sm text-muted-foreground" role="status">
              Showing the copy saved on this device. Reconnect to change it.
            </p>
          </Show>

          <Show when={store.tripId || (searchParams.tripId as string | undefined)}>
            <div class="mt-4">
              <EditTripCTA
                tripId={(store.tripId || (searchParams.tripId as string | undefined)) ?? null}
                cityName={cityName()}
              />
            </div>
          </Show>

          <For each={gastronomies()}>
            {(g) => <GastronomySection gastronomy={g} compact class="mt-10" />}
          </For>

          <Show when={extraStops().length > 0}>
            <div class="mt-10">
              <SectionHeader
                kicker="Also nearby"
                title="More to explore"
                subtitle="Optional stops around your route"
              />
              <div class="space-y-3">
                <For each={extraStops()}>
                  {(stop, i) => (
                    <StopCard
                      stop={stop}
                      index={i()}
                      selected={selectedId() === stop.name}
                      onClick={(s) => setSelectedId(s.name)}
                    />
                  )}
                </For>
              </div>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  );

  return (
    <>
      <Show when={showsDay() ? dayTrip() : undefined}>
        {(trip) => (
          <TripDayView
            trip={trip()}
            dayId={liveDayId()!}
            // Picked on the day screen: the traveller stays on Day, whatever
            // the day holds.
            onDayChange={(id) => {
              setPickedDayId(id);
              setPickedView("day");
            }}
            access={
              tripView.canEdit()
                ? "owner"
                : dayAccessOf(trip(), holdsSession(isAuthenticated(), getAuthToken()))
            }
            api={dayApi}
            orderTools={stopOrderSupport() === "new"}
            // What the search found besides the plan: every city's, as loaded.
            loadPlaces={loadSearchPlaces}
            // The trip view has already taken the saved trip (see `send`).
            onTrip={() => {}}
            onMarkSaved={(stopId, status) => {
              const now = tripView.trip();
              if (now) tripView.adopt(withStopMark(now, stopId, status));
            }}
            onOverview={() => setPickedView("overview")}
            aboveTabBar={isAuthenticated()}
          />
        )}
      </Show>
      {/* Today's page is Overview. It stays mounted under the day screen, so
          its scroll and what was typed into it are there on return. Its map
          is the exception: see MapContent. */}
      <div class={showsDay() ? "hidden" : undefined}>
        <SplitView listContent={ListContent} mapContent={MapContent} initialMode="split" />
      </div>
      <Show when={detailOpen()}>
        <DetailedItemModal
          item={detailItem()}
          isOpen={detailOpen()}
          onClose={() => setDetailOpen(false)}
          hideAddToTrip
        />
      </Show>
      <Show when={linkAsked() && tripView.trip()}>
        {(trip) => (
          <Loading>
            <TripSharePanel
              open={linkOpen()}
              onOpenChange={setLinkOpen}
              tripId={trip().id}
              visibility={trip().visibility}
              shareCode={trip().shareCode}
              // The trip here is held by hand, not read from the query the
              // panel refreshes, so its new level is written onto it.
              onChanged={(now) => tripView.adopt({ ...trip(), ...now })}
            />
          </Loading>
        )}
      </Show>
      <FloatingChat
        getStreamingData={() => store.data}
        setStreamingData={(next) =>
          setStore((d) => {
            assignMerged(d, "data", typeof next === "function" ? next(d.data) : next);
          })
        }
        initialSessionId={searchParams.sessionId as string | undefined}
        trip={chatTrip()}
        onTripChanged={(trip, kind) => {
          // The card hands back the trip as applied; without one, reread it.
          if (trip) tripView.adopt(trip);
          else void tripView.refetch();
          capture("itinerary_change_applied", { kind });
        }}
        onTripStale={() => void tripView.refetch()}
      />
    </>
  );
}
