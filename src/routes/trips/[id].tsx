import {
  createSignal,
  For,
  Show,
  createEffect,
  createMemo,
  flush,
  onCleanup,
  Loading,
} from "solid-js";
import { useNavigate, useParams, useSearchParams } from "@solidjs/router";
import { AlertTriangle, Plus, Sparkles } from "~/ui/icons";
import TripChecklists from "~/components/trip/TripChecklists";
import {
  useTrip,
  useReorderStops,
  useRenameStop,
  useEditStopDuration,
  useSetConstraint,
  useAddStop,
  useRemoveStop,
  useAddDay,
  useRemoveDay,
  useSetStopNote,
  useReplaceStop,
  type Trip,
  type TripDay,
  type TripStop,
  type TripConstraint,
  rememberTrip,
  mayApplySuggestions,
  isTripConflict,
} from "~/lib/api/trips";
import { useQueryClient } from "@tanstack/solid-query";
import TripPlanPanel from "~/components/trip/TripPlanPanel";
import { TripStayTransport } from "~/components/trip/StayTransportSection";
import type { DayStart } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { useUserSubscription } from "~/lib/api/billing";
import { canUsePro } from "~/lib/subscription";
import { cacheTripOffline } from "~/lib/trip-offline-cache";
import {
  recordRecommendationEvents,
  type RecommendationEventName,
} from "~/lib/api/recommendations";
import PlacePicker from "~/components/trip/PlacePicker";
import TripHero from "~/components/trip/TripHero";
import { lazyChunk } from "~/lib/lazyChunk";
import { useTripTracking } from "~/lib/api/trip-capability";
import { deleteTripWithUndo } from "~/lib/trips/delete-with-undo";
import TripPreferences from "~/components/trip/TripPreferences";
import TripDaySection from "~/components/trip/TripDaySection";
import TripStopRow from "~/components/trip/TripStopRow";
import { CheckSourceNote } from "~/components/itinerary/LazyCheck";
import HowWasIt from "~/components/ranking/HowWasIt";
import TripLegRow from "~/components/trip/TripLegRow";
import TripDetailSkeleton from "~/components/trip/TripDetailSkeleton";
import TripMoney from "~/components/TripMoney";
import LocalWeather from "~/components/LocalWeather";
import TripGlobe from "~/components/features/Globe/TripGlobe";
import { Alert, AlertDescription, AlertTitle } from "~/ui/alert";
import { Button } from "~/ui/button";
import { colorForMapDay } from "~/lib/theme-colors";
import type { POI } from "~/lib/api/types";
import TripSharePanel from "~/components/social/TripSharePanel";
import { hasShutStop } from "~/lib/stop-check";
import TripMembersBar from "~/components/trip/TripMembersBar";
import TripProposals from "~/components/trip/TripProposals";
import TripComments from "~/components/trip/TripComments";
import { flattenCommentPages, useTripComments } from "~/lib/api/trip-comments";
import {
  useProposeTripChange,
  useTripProposals,
  type SuggestedChange,
} from "~/lib/api/trip-proposals";
import { useAuth } from "~/contexts/AuthContext";
import { useMarkStop, type StopMark } from "~/lib/api/gamification";
import { showToast } from "~/lib/toast-store";
import { tripHasEnded } from "~/lib/recap/recap";
import { FindFlightsButton } from "~/components/flights/FindFlightsDialog";
import { planApi } from "~/lib/api/trip-plan";
import { mapTrip } from "~/lib/api/trips";
import { Code, ConnectError } from "@connectrpc/connect";

// Opened on demand from the More menu, so their code loads only when asked for.
const RenameTripDialog = lazyChunk(() => import("~/components/trip/RenameTripDialog"));
const DeleteTripDialog = lazyChunk(() => import("~/components/trip/DeleteTripDialog"));
const TripHistorySheet = lazyChunk(() => import("~/components/trip/TripHistorySheet"));

/** Per-trip edit-mode memory, so a reload mid-edit does not drop you back into read mode. */
const editingKey = (tripId: string) => `loci.trip.editing.${tripId}`;

/** How long after a trip opens to look once more for a fix the server offers. */
const FIX_RECHECK_MS = 4000;

export default function TripEditor() {
  const params = useParams();
  const tripQuery = useTrip(() => params.id!);
  const queryClient = useQueryClient();
  const subscriptionQuery = useUserSubscription();
  const { user } = useAuth();
  const isPro = () => canUsePro(subscriptionQuery.data?.plan);

  const reorder = useReorderStops();
  const rename = useRenameStop();
  const editDur = useEditStopDuration();
  const setConstraint = useSetConstraint();
  const add = useAddStop();
  const remove = useRemoveStop();
  const replace = useReplaceStop();
  const addDay = useAddDay();
  const removeDay = useRemoveDay();
  const setStopNote = useSetStopNote();
  const navigate = useNavigate();
  const tracking = useTripTracking();
  const markStop = useMarkStop();
  const [markingStopID, setMarkingStopID] = createSignal<string | null>(null);

  const [sharing, setSharing] = createSignal(false);
  const [conflict, setConflict] = createSignal(false);
  const [replacingStopID, setReplacingStopID] = createSignal<string | null>(null);
  const [removeConfirmID, setRemoveConfirmID] = createSignal<string | null>(null);
  // Only which dialog is open is kept here; each gets the trip from the query,
  // so a retry after a conflict sends the refetched version.
  // The note editor and the remove-day confirmation live here, not in their
  // rows: a conflict refetch swaps in a new trip and rebuilds every row.
  const [noteStopID, setNoteStopID] = createSignal<string | null>(null);
  const [noteDraft, setNoteDraft] = createSignal<string | undefined>();
  const [removeDayConfirmID, setRemoveDayConfirmID] = createSignal<string | null>(null);
  const [dialog, setDialog] = createSignal<"rename" | "history" | "delete" | null>(null);

  /**
   * Read mode is the default: the page is read far more often than it is
   * edited, and the controls were drowning the itinerary. The choice is
   * remembered per trip so a reload mid-edit does not undo it.
   */
  const [editing, setEditing] = createSignal(() => {
    try {
      return localStorage.getItem(editingKey(params.id!)) === "1";
    } catch {
      /* private mode / storage disabled — read mode is a fine default */
      return false;
    }
  });
  createEffect(
    () => [params.id!, editing()] as const,
    ([tripId, isEditing]) => {
      try {
        localStorage.setItem(editingKey(tripId), isEditing ? "1" : "0");
      } catch {
        /* nothing to do; the toggle still works for this session */
      }
    },
  );

  const trip = () => tripQuery.data;
  /**
   * The owner edits the trip. A co-planner's adds, swaps, moves and removals
   * become suggestions the owner applies; a viewer only reads.
   */
  const isOwner = () => !trip()?.owner;
  const canSuggest = () => trip()?.viewerRole === "co_planner";
  const [suggesting, setSuggesting] = createSignal(false);
  const changes = () => (isOwner() ? "direct" : canSuggest() ? "suggest" : "none");
  const stopControls = () => (isOwner() ? editing() : canSuggest() && suggesting());
  const version = () => trip()?.version ?? 0n;
  /** Rename, history, delete, days and notes: the owner, on a server that tracks trips. */
  const ownerTools = () => isOwner() && tracking() === "new";
  /** Days are added and removed on single-city trips only. */
  const dayControls = () => ownerTools() && editing() && (trip()?.cities?.length ?? 0) <= 1;

  // Each stay's transport section loads on its own and hands back how every
  // day in its city begins from the hotel; the day sections draw that line.
  const [dayStarts, setDayStarts] = createSignal<Record<string, DayStart[]>>({});
  const reportDayStarts = (city: string, starts: DayStart[] | undefined) =>
    setDayStarts((all) => {
      const next = { ...all };
      if (starts) next[city] = starts;
      else delete next[city];
      return next;
    });
  const dayStartFor = (dayId: string) =>
    Object.values(dayStarts())
      .flat()
      .find((s) => s.dayId === dayId);

  const propose = useProposeTripChange();
  /** A trip planned together has comments; one nobody else is on does not. */
  const shared = () => !!trip() && (!isOwner() || (trip()?.members?.length ?? 0) > 0);
  /**
   * A stop whose place is shut all day: the server may be offering to move
   * it to a day the place is open, as a suggestion for the owner.
   */
  const mayHaveFix = () => isOwner() && hasShutStop(trip()?.days ?? []);
  /** A trip planned together has suggestions; so does one with a fix. */
  const proposalsQuery = useTripProposals(
    () => params.id,
    () => !!trip() && (shared() || mayHaveFix()),
  );
  const proposals = () => proposalsQuery.data ?? [];

  // The server works a fix out behind the read that shows the shut stop, so
  // the first look for suggestions can come back before it is stored. Look
  // once more, once per trip; a trip with no fix to offer stays empty.
  //
  // The timer is held outside the effect on purpose: the effect runs again
  // whenever the trip or the list changes, and a timer it owned would be
  // cleared by the first of those and never set again.
  let lookedAgainFor: string | undefined;
  let lookAgain: ReturnType<typeof setTimeout> | undefined;
  createEffect(
    () => {
      const id = trip()?.id;
      if (!id || !mayHaveFix()) return undefined;
      if (!proposalsQuery.isSuccess || proposals().length > 0) return undefined;
      return id;
    },
    (id) => {
      if (!id || lookedAgainFor === id) return;
      lookedAgainFor = id;
      clearTimeout(lookAgain);
      lookAgain = setTimeout(() => {
        // Still on that trip: the route is reused from one trip to the next.
        if (trip()?.id === id) void proposalsQuery.refetch();
      }, FIX_RECHECK_MS);
    },
  );
  onCleanup(() => clearTimeout(lookAgain));
  const commentsQuery = useTripComments(() => params.id, shared);
  // Guarded read: touching .data while pending suspends the whole route. Not
  // isSuccess: a failed "Load older" turns the status to error but keeps the
  // pages already loaded, and those should stay on screen.
  const comments = createMemo(() =>
    flattenCommentPages(
      commentsQuery.isPending || commentsQuery.isLoadingError ? undefined : commentsQuery.data,
    ),
  );

  /**
   * A trip brief that saw a closed stop links here with ?swap=<stop>: open the
   * swap picker on it, as a direct edit for the owner and a suggestion for a
   * co-planner. A viewer just sees the trip. Once per visit.
   */
  const [searchParams, setSearchParams] = useSearchParams();
  createEffect(
    () => {
      const swap = typeof searchParams.swap === "string" ? searchParams.swap : undefined;
      const t = trip();
      if (!swap || !t) return undefined;
      return {
        swap,
        mode: changes(),
        found: t.days.some((d) => d.stops.some((s) => s.id === swap)),
      };
    },
    (hit) => {
      if (!hit) return;
      setSearchParams({ swap: undefined }, { replace: true });
      if (hit.mode === "none" || !hit.found) return;
      if (hit.mode === "direct") setEditing(true);
      else setSuggesting(true);
      setReplacingStopID(hit.swap);
    },
  );
  const suggest = async (change: SuggestedChange, onDone?: () => void) => {
    try {
      const p = await propose.mutate({ tripId: params.id!, baseVersion: version(), change });
      onDone?.();
      showToast({ id: `suggested-${p.id}`, title: "Suggestion sent to the planner" });
    } catch {
      showToast({ id: `suggest-failed-${params.id}`, title: "Couldn't send that suggestion" });
    }
  };

  /**
   * The trip's primary city, for weather and currency.
   *
   * Taken from the first day that carries coordinates rather than from the
   * trip's city *name*: a multi-city trip's days each know where they are, and
   * a name would have to be geocoded to be useful.
   */
  const primaryCityCoords = () => {
    const day = trip()?.days?.find((d) => d.cityLat != null && d.cityLon != null);
    return day ? { lat: day.cityLat!, lon: day.cityLon! } : undefined;
  };

  /** Total driving distance across the trip's legs. Zero hides the fuel line. */
  const totalDriveKm = () => (trip()?.legs ?? []).reduce((sum, l) => sum + (l.distanceKm ?? 0), 0);

  createEffect(
    () => trip(),
    (t) => {
      if (t?.id) cacheTripOffline(t);
    },
  );

  const onMutationError = (err: unknown) => {
    if (isTripConflict(err)) {
      setConflict(true);
      void tripQuery.refetch();
    }
  };

  const saveNote = async (stop: TripStop, note: string): Promise<boolean> => {
    try {
      await setStopNote.mutate({
        tripId: params.id!,
        stopId: stop.id,
        note,
        baseVersion: version(),
      });
      return true;
    } catch (err) {
      onMutationError(err);
      // A conflict has its banner; anything else needs saying.
      if (!isTripConflict(err)) {
        showToast({ id: `note-failed-${stop.id}`, title: "Could not save the note. Try again." });
      }
      return false;
    }
  };

  const addDayAtEnd = () => {
    const last = trip()?.days.at(-1);
    void addDay
      .mutate({ tripId: params.id!, baseVersion: version(), afterDayId: last?.id })
      .catch(onMutationError);
  };

  const removeDayById = (day: TripDay) => {
    // A mutation holds the writes made in the same frame until it settles;
    // land the closed confirmation first so it does not wait on the server.
    flush();
    void removeDay
      .mutate({ tripId: params.id!, dayId: day.id, baseVersion: version() })
      .catch(onMutationError);
  };

  /** Deleting leaves the page only once the trip is gone; a failure already toasted. */
  const deleteThisTrip = async () => {
    const t = trip();
    if (!t) return;
    await deleteTripWithUndo(queryClient, t);
    setDialog(null);
    navigate("/trips");
  };

  /**
   * Walked or skipped. Shown at once (the server only adds points), put back
   * from the server if the call fails. A finished day or trip is the one
   * moment worth a toast.
   */
  const setStopMark = async (day: TripDay, stop: TripStop, mark: StopMark) => {
    const t = trip();
    if (!t) return;
    const key = ["trips", "detail", t.id];
    queryClient.setQueryData(key, (old: Trip | undefined) =>
      old
        ? {
            ...old,
            days: old.days.map((d) =>
              d.id !== day.id
                ? d
                : { ...d, stops: d.stops.map((s) => (s.id === stop.id ? { ...s, mark } : s)) },
            ),
          }
        : old,
    );
    setMarkingStopID(stop.id);
    // A mutation holds the writes made in the same frame until it settles;
    // land the busy mark first so it shows while the call is in flight.
    flush();
    try {
      const res = await markStop.mutate({ tripId: t.id, dayId: day.id, stopId: stop.id, mark });
      if (res.tripFinished) {
        showToast({
          id: `field-trip-${t.id}`,
          title: `Trip finished · +${res.points} field score`,
          action: { label: "Field", href: "/field" },
        });
      } else if (res.dayFinished) {
        showToast({
          id: `field-day-${day.id}`,
          title: `Day ${day.dayNumber} finished · +${res.points} field score`,
          action: { label: "Field", href: "/field" },
        });
      }
    } catch {
      void queryClient.invalidateQueries({ queryKey: key });
    } finally {
      setMarkingStopID(null);
    }
  };

  const moveStop = (day: TripDay, index: number, dir: -1 | 1) => {
    const ids = day.stops.map((s) => s.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    if (!isOwner()) {
      void suggest({ kind: "moveStop", stopId: ids[index], toDayId: day.id, toIndex: j });
      return;
    }
    [ids[index], ids[j]] = [ids[j], ids[index]];
    reorder
      .mutate({ tripId: params.id!, dayId: day.id, orderedStopIds: ids, baseVersion: version() })
      .catch(onMutationError);
  };

  const renameStop = (stop: TripStop, name: string) => {
    if (name === stop.name || !name.trim()) return;
    rename
      .mutate({ tripId: params.id!, stopId: stop.id, name, baseVersion: version() })
      .catch(onMutationError);
  };

  const retimeStop = (stop: TripStop, startMinute?: number, durationMinutes?: number) => {
    editDur
      .mutate({
        tripId: params.id!,
        stopId: stop.id,
        startMinute,
        durationMinutes: durationMinutes ?? stop.durationMinutes ?? 0,
        baseVersion: version(),
      })
      .catch(onMutationError);
  };

  const updateConstraints = (patch: Partial<TripConstraint>) => {
    const t = trip();
    if (!t) return;
    setConstraint
      .mutate({
        tripId: params.id!,
        constraints: { ...t.constraints, ...patch },
        baseVersion: version(),
      })
      .catch(onMutationError);
  };

  const addStop = (day: TripDay, poi: POI) => {
    const stop: TripStop = {
      id: crypto.randomUUID(),
      poiId: poi.id,
      orderIndex: day.stops.length,
      name: poi.name,
      notes: poi.description_poi || poi.description || "Added from place search",
    };
    if (!isOwner()) {
      void suggest({ kind: "addStop", dayId: day.id, stop });
      return;
    }
    add
      .mutate({ tripId: params.id!, dayId: day.id, baseVersion: version(), stop })
      .catch(onMutationError);
  };

  const removeStop = (stop: TripStop) => {
    if (removeConfirmID() !== stop.id) {
      setRemoveConfirmID(stop.id);
      return;
    }
    if (!isOwner()) {
      void suggest({ kind: "removeStop", stopId: stop.id }, () => setRemoveConfirmID(null));
      return;
    }
    remove
      .mutate({ tripId: params.id!, stop, baseVersion: version() })
      .then(() => {
        setRemoveConfirmID(null);
      })
      .catch(onMutationError);
  };

  const replaceStop = (stop: TripStop, poi: POI) => {
    const replacement: TripStop = {
      ...stop,
      id: crypto.randomUUID(),
      poiId: poi.id,
      name: poi.name,
      notes: poi.description_poi || poi.description || "Replaced from place search",
      recommendationTrace: undefined,
    };
    if (!isOwner()) {
      void suggest({ kind: "replaceStop", stopId: stop.id, replacement }, () =>
        setReplacingStopID(null),
      );
      return;
    }
    replace
      .mutate({ tripId: params.id!, currentStop: stop, baseVersion: version(), replacement })
      .then(() => {
        setReplacingStopID(null);
      })
      .catch(onMutationError);
  };

  // The stop the traveller just marked visited, asked "How was it?" in place.
  const [ratingStopID, setRatingStopID] = createSignal<string | null>(null);

  const recordStopOutcome = (
    stop: TripStop,
    eventType: RecommendationEventName,
    rating?: number,
  ) => {
    if (!stop.recommendationTrace) return;
    if (eventType === "RECOMMENDATION_EVENT_TYPE_VISIT_CONFIRMED" && stop.poiId) {
      setRatingStopID(stop.id);
    }
    void recordRecommendationEvents([
      {
        eventType,
        trace: stop.recommendationTrace,
        poiId: stop.poiId,
        tripId: params.id!,
        rating,
      },
    ]);
  };

  return (
    <main class="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <Show when={tripQuery.isLoading}>
        <TripDetailSkeleton />
      </Show>

      <Show when={tripQuery.isError}>
        <Alert variant="destructive" class="flex flex-wrap items-center gap-3">
          <AlertTriangle class="h-4 w-4" aria-hidden="true" />
          <AlertTitle class="mr-auto">Couldn't load this trip.</AlertTitle>
          <Button size="sm" variant="outline" onClick={() => void tripQuery.refetch()}>
            Retry
          </Button>
        </Alert>
      </Show>

      <Show when={trip()} keyed>
        {(t) => (
          <>
            <TripHero
              trip={t}
              tripId={params.id!}
              isPro={isPro()}
              editing={editing() && isOwner()}
              onEditingChange={setEditing}
              onShare={() => setSharing(true)}
              sharing={false}
              more={
                ownerTools()
                  ? {
                      onRename: () => setDialog("rename"),
                      onHistory: () => setDialog("history"),
                      onDelete: () => setDialog("delete"),
                    }
                  : undefined
              }
            />

            <Show when={tripHasEnded(t)}>
              <a
                href={`/recap/trip/${params.id}`}
                class="loci-card mb-4 flex items-center gap-3 p-4 transition-colors hover:bg-muted/60"
              >
                <Sparkles class="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <span class="min-w-0 flex-1">
                  <span class="block font-medium">Your trip recap</span>
                  <span class="block text-sm text-muted-foreground">
                    The places, the kilometres and what Loci learned about your taste.
                  </span>
                </span>
                <span class="text-sm font-medium text-primary">See it</span>
              </a>
            </Show>

            <TripMembersBar
              trip={t}
              currentUserId={user()?.id}
              suggesting={canSuggest() ? suggesting() : undefined}
              onToggleSuggest={() => setSuggesting((on) => !on)}
            />

            <Show when={proposals().length > 0}>
              <TripProposals
                tripId={t.id}
                proposals={proposals()}
                isOwner={isOwner()}
                reactions={shared()}
                mayApply={mayApplySuggestions(t)}
                currentUserId={user()?.id}
                baseVersion={tripQuery.isFetching ? undefined : t.version}
                onConflict={() => tripQuery.refetch()}
              />
            </Show>

            <Show when={shared()}>
              <TripComments
                tripId={t.id}
                comments={comments().comments}
                hasMore={comments().hasMore}
                loadingOlder={commentsQuery.isFetchingNextPage}
                olderFailed={commentsQuery.isFetchNextPageError}
                onLoadOlder={() => void commentsQuery.fetchNextPage()}
                stops={t.days.flatMap((d) => d.stops.map((s) => ({ id: s.id, name: s.name })))}
              />
            </Show>

            <TripSharePanel
              open={sharing()}
              onOpenChange={setSharing}
              tripId={params.id!}
              visibility={t.visibility}
              shareCode={t.shareCode}
            />

            <Show when={conflict()}>
              <Alert class="mb-4 border-accent/50">
                <AlertTriangle class="h-4 w-4" aria-hidden="true" />
                <AlertTitle>This trip changed on another device</AlertTitle>
                <AlertDescription>
                  Reloaded the latest version — re-apply your edit.
                </AlertDescription>
              </Alert>
            </Show>

            {/* Trip-time context for the primary city, and what the driving
                costs. driveKm is the sum of the legs the trip actually
                carries — the fuel estimate is meaningless without it, and this
                is the only page that knows the real distances. */}
            <Show when={primaryCityCoords()}>
              {(c) => (
                <section aria-label="Trip context" class="mb-6 space-y-3">
                  <LocalWeather latitude={c().lat} longitude={c().lon} />
                  <TripMoney latitude={c().lat} longitude={c().lon} driveKm={totalDriveKm()} />
                </section>
              )}
            </Show>

            {/* This trip's own cities and legs. Only rendered when the trip
                actually carries coordinates — a single-city trip with no legs
                has no geometry worth a globe. */}
            <Show when={t.legs && t.legs.length > 0}>
              <section aria-labelledby="trip-globe-heading" class="mb-6">
                <h2
                  id="trip-globe-heading"
                  class="font-coord mb-3 text-[11px] uppercase tracking-[0.16em] text-muted-foreground"
                >
                  Route
                </h2>
                <div class="overflow-hidden rounded-2xl border border-border">
                  <TripGlobe trips={[t]} class="h-[320px]" />
                </div>
              </section>
            </Show>

            {/* The plan (dates, stays, flights) is the owner's to edit; a friend
                reading a shared trip sees it in the day list and header. */}
            <Show when={!t.owner && t.cityName}>
              <div class="mb-3">
                <FindFlightsButton
                  source="trip"
                  city={t.cityName}
                  lat={t.days[0]?.cityLat}
                  lon={t.days[0]?.cityLon}
                  startDate={t.startDate}
                  endDate={t.endDate}
                  // eslint-disable-next-line solid/reactivity -- an event callback prop: it runs on the event, not as a tracked scope
                  onSave={async (search) => {
                    try {
                      rememberTrip(
                        queryClient,
                        mapTrip(await planApi.addFlight(t.id, search, t.version)),
                      );
                      return true;
                    } catch (err) {
                      if (err instanceof ConnectError && err.code === Code.FailedPrecondition) {
                        setConflict(true);
                        void tripQuery.refetch();
                      }
                      return false;
                    }
                  }}
                />
              </div>
            </Show>
            <Show when={!t.owner}>
              <TripPlanPanel
                trip={t}
                onUpdated={(updated) => rememberTrip(queryClient, updated)}
                onConflict={() => {
                  setConflict(true);
                  void tripQuery.refetch();
                }}
              />
            </Show>

            {/* Getting around from each stay. Unlike the plan panel this is
                for everyone who can open the trip: a friend reading it wants
                to know how far the metro is as much as the planner does. */}
            <For each={t.stays}>
              {(stay) => (
                <TripStayTransport
                  tripId={t.id}
                  cityName={stay.cityName}
                  stayName={stay.name}
                  version={t.version}
                  source="trip"
                  onDayStarts={reportDayStarts}
                />
              )}
            </For>

            <Show when={isOwner()}>
              <TripPreferences constraints={t.constraints} onChange={updateConstraints} />
            </Show>

            <For each={t.days}>
              {(day) => (
                <>
                  {/* On a multi-city trip, the drive to the next city belongs
                      between the days, which is where it actually happens. */}
                  <For
                    each={(t.legs ?? []).filter(
                      (l) => l.afterDay === day.dayNumber - 1 && l.afterDay > 0,
                    )}
                  >
                    {(leg) => <TripLegRow leg={leg} />}
                  </For>

                  <TripDaySection
                    day={day}
                    tripCityName={t.cityName}
                    dayStart={dayStartFor(day.id)}
                    onRemoveDay={dayControls() ? () => removeDayById(day) : undefined}
                    removeConfirming={removeDayConfirmID() === day.id}
                    onRemoveConfirming={(open) => setRemoveDayConfirmID(open ? day.id : null)}
                    removeDayDisabled={t.days.length <= 1 || removeDay.isPending}
                    dotColor={colorForMapDay(day.dayNumber - 1)}
                    addSlot={
                      stopControls() ? (
                        <PlacePicker
                          cityName={t.cityName}
                          label={
                            isOwner()
                              ? `Add another place to Day ${day.dayNumber}`
                              : `Suggest a place for Day ${day.dayNumber}`
                          }
                          busy={add.isPending || propose.isPending}
                          onSelect={(poi) => addStop(day, poi)}
                        />
                      ) : undefined
                    }
                  >
                    <For each={day.stops}>
                      {(stop, i) => (
                        <>
                          <TripStopRow
                            stop={stop}
                            index={i()}
                            isFirst={i() === 0}
                            isLast={i() === day.stops.length - 1}
                            editing={stopControls()}
                            changes={changes()}
                            dotColor={colorForMapDay(day.dayNumber - 1)}
                            replacing={replacingStopID() === stop.id}
                            removeConfirming={removeConfirmID() === stop.id}
                            onMove={(dir) => moveStop(day, i(), dir)}
                            onRename={(name) => renameStop(stop, name)}
                            onRetime={(start, duration) => retimeStop(stop, start, duration)}
                            onToggleReplace={() =>
                              setReplacingStopID((current) =>
                                current === stop.id ? null : stop.id,
                              )
                            }
                            onRemove={() => removeStop(stop)}
                            onCancelRemove={() => setRemoveConfirmID(null)}
                            onOutcome={(eventType, rating) =>
                              recordStopOutcome(stop, eventType, rating)
                            }
                            onMark={isOwner() ? (mark) => setStopMark(day, stop, mark) : undefined}
                            marking={markingStopID() === stop.id}
                            dayDate={day.date}
                            onSetNote={ownerTools() ? (note) => saveNote(stop, note) : undefined}
                            noting={noteStopID() === stop.id}
                            onNotingChange={(open) => {
                              setNoteStopID(open ? stop.id : null);
                              setNoteDraft(undefined);
                            }}
                            noteDraft={noteStopID() === stop.id ? noteDraft() : undefined}
                            onNoteDraft={setNoteDraft}
                          >
                            <PlacePicker
                              cityName={t.cityName}
                              label={`Replace ${stop.name}`}
                              busy={replace.isPending || propose.isPending}
                              onSelect={(poi) => replaceStop(stop, poi)}
                              onCancel={() => setReplacingStopID(null)}
                            />
                          </TripStopRow>
                          <Show when={ratingStopID() === stop.id}>
                            <div class="my-2 ml-8">
                              <HowWasIt
                                poiId={stop.poiId}
                                name={stop.name}
                                cityName={t.cityName}
                                onDone={() => setRatingStopID(null)}
                              />
                            </div>
                          </Show>
                        </>
                      )}
                    </For>
                  </TripDaySection>
                </>
              )}
            </For>

            <Show when={dayControls()}>
              <div class="no-print mb-6">
                <Button
                  variant="outline"
                  size="sm"
                  class="gap-1.5"
                  disabled={addDay.isPending}
                  onClick={addDayAtEnd}
                >
                  <Plus class="h-4 w-4" aria-hidden="true" />
                  Add day
                </Button>
              </div>
            </Show>

            <Show when={t.days.some((d) => d.stops.some((s) => s.check))}>
              <CheckSourceNote class="mb-6" />
            </Show>

            {/* The journey home, which has no day after it. */}
            <For each={(t.legs ?? []).filter((l) => l.afterDay >= t.days.length && l.afterDay > 0)}>
              {(leg) => <TripLegRow leg={leg} homeward />}
            </For>

            {/* Packing and expenses are the owner's own lists. */}
            <Show when={isOwner()}>
              <TripChecklists tripId={params.id!} />
            </Show>
          </>
        )}
      </Show>

      {/* Outside the keyed block above: a conflict refetch swaps in a new trip
          object, and these must keep their typed text and messages. */}
      <Show when={ownerTools() ? trip() : undefined}>
        {(t) => (
          <>
            {/* Each is loaded the first time it opens, and mounted only while open. */}
            <Show when={dialog() === "rename"}>
              <Loading>
                <RenameTripDialog
                  trip={t()}
                  open
                  onClose={() => setDialog(null)}
                  onConflict={() => setConflict(true)}
                />
              </Loading>
            </Show>
            <Show when={dialog() === "history"}>
              <Loading>
                <TripHistorySheet
                  tripId={t().id}
                  version={t().version}
                  open
                  onClose={() => setDialog(null)}
                />
              </Loading>
            </Show>
            <Show when={dialog() === "delete"}>
              <Loading>
                <DeleteTripDialog
                  title={t().title}
                  open
                  onConfirm={deleteThisTrip}
                  onClose={() => setDialog(null)}
                />
              </Loading>
            </Show>
          </>
        )}
      </Show>
    </main>
  );
}
