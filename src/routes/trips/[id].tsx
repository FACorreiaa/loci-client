import { createSignal, Show, createEffect, createMemo, flush, onCleanup } from "solid-js";
import { useLocation, useParams, useSearchParams } from "@solidjs/router";
import {
  fetchTrip,
  isTripConflict,
  mayApplySuggestions,
  rememberTrip,
  tripEdits,
  tripKeys,
  useTrip,
  type Trip,
} from "~/lib/api/trips";
import { useQueryClient } from "@tanstack/solid-query";
import { cacheTripOffline, currentOfflineUserId } from "~/lib/trip-offline-cache";
import { recordRecommendationEvents } from "~/lib/api/recommendations";
import { AlertTriangle } from "~/ui/icons";
import { Alert, AlertTitle } from "~/ui/alert";
import { Button } from "~/ui/button";
import TripDetailSkeleton from "~/components/trip/TripDetailSkeleton";
import type { TripPage } from "~/components/trip/TripOverview";
import TripOverviewView from "~/components/trip/TripOverviewView";
import { hasShutStop } from "~/lib/stop-check";
import { flattenCommentPages, useTripComments } from "~/lib/api/trip-comments";
import { fixDayApi, type FixChip } from "~/lib/api/fix-day";
import {
  useFixMyDay,
  useFixMyDayKnown,
  useTripProgress,
  useTripProgressKnown,
} from "~/lib/api/entitlements";
import { todayOf } from "~/lib/dashboard/today";
import { fixChipsFor } from "~/lib/fixday/eligible";
import { useTripProposals } from "~/lib/api/trip-proposals";
import { useAuth } from "~/contexts/AuthContext";
import { useMarkStop, type StopMark } from "~/lib/api/gamification";
import TripDayView from "~/components/trip/TripDayView";
import type { LiveDayApi } from "~/components/liveday/types";
import {
  noteStopOrderUnimplemented,
  setStopLocked,
  suggestStopOrder,
  useStopOrderSupport,
} from "~/lib/api/stop-order";
import {
  allowedView,
  chooseView,
  cityFromParam,
  dayAccessOf,
  dayIdFromParam,
  fixFromParam,
  holdsSession,
  openingDayId,
  viewFromParam,
  withSeenStops,
  withStopMark,
  type TripViewName,
} from "~/lib/trips/live-day-host";
import { readUpTo, rememberRead, unreadCount } from "~/lib/trips/comments-read";
import { toastForFinish, toastForMark } from "~/lib/trips/mark-toast";
import { createFinishHeal } from "~/lib/trips/finish-heal";
import { tripProgressApi } from "~/lib/api/trip-progress";
import { getAuthToken } from "~/lib/auth/tokens";

/** Per-trip edit-mode memory, so a reload mid-edit does not drop you back into read mode. */
const editingKey = (tripId: string) => `loci.trip.editing.${tripId}`;

/** The longest a plain link waits to hear whether there are suggestions. */
const SUGGESTIONS_WAIT_MS = 1500;

/** How long after a trip opens to look once more for a fix the server offers. */
const FIX_RECHECK_MS = 4000;

/**
 * The places the trip's searches found besides its plan, for the day map's
 * "Food & sights". Loaded on demand: the chat API stays out of this page's
 * own code until the toggle is first turned on.
 */
const loadTripPlaces = async (trip: Trip) => {
  const [{ getChatSession }, { placesFromCityResponse }] = await Promise.all([
    import("~/lib/api/llm"),
    import("~/lib/liveday/day-places"),
  ]);
  const sessions = [
    ...new Set([trip.sourceSessionId, ...(trip.cities ?? []).map((c) => c.sessionId)]),
  ].filter((id): id is string => !!id);
  const answers = await Promise.allSettled(sessions.map((id) => getChatSession(id)));
  // Every search failed to load: say so, rather than "found nothing".
  if (answers.length > 0 && answers.every((a) => a.status === "rejected")) {
    throw new Error("the trip's searches could not be loaded");
  }
  const seen = new Set<string>();
  return answers
    .flatMap((a) => (a.status === "fulfilled" ? placesFromCityResponse(a.value) : []))
    .filter((p) => !seen.has(p.id) && Boolean(seen.add(p.id)));
};

export default function TripEditor() {
  const params = useParams();
  const tripQuery = useTrip(() => params.id!);
  const queryClient = useQueryClient();
  /** Lock and Best order, on a server that has them. */
  const stopOrder = useStopOrderSupport();
  const { user } = useAuth();
  const markStop = useMarkStop();

  const [conflict, setConflict] = createSignal(false);
  const [replacingStopID, setReplacingStopID] = createSignal<string | null>(null);
  // The note being written is kept here: it outlives the row (a conflict
  // refetch rebuilds every row) and a look at the day screen.
  const [noteStopID, setNoteStopID] = createSignal<string | null>(null);
  const [noteDraft, setNoteDraft] = createSignal<string | undefined>();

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
  /**
   * A `?fix=` link (a push notification) is decided first: it either opens
   * today's chips or is dropped, and only then does a `?swap=` with it run.
   */
  const fixPending = () => searchParams.fix !== undefined;
  createEffect(
    () => {
      const swap = typeof searchParams.swap === "string" ? searchParams.swap : undefined;
      const t = trip();
      if (!swap || !t || fixPending()) return undefined;
      return {
        swap,
        mode: changes(),
        found: t.days.some((d) => d.stops.some((s) => s.id === swap)),
      };
    },
    (hit) => {
      if (!hit) return;
      // The picker it opens is in Overview: stay there once the param is gone.
      setSearchParams({ swap: undefined, view: "overview" }, { replace: true });
      if (hit.mode === "none" || !hit.found) return;
      if (hit.mode === "direct") setEditing(true);
      else setSuggesting(true);
      setReplacingStopID(hit.swap);
    },
  );
  // ---- ?fix= links: open the chips on today's day, never send anything ----
  const fixOn = useFixMyDay();
  const fixKnown = useFixMyDayKnown();
  const tripProgressOn = useTripProgress();
  const progressKnown = useTripProgressKnown();
  // Held with the trip it was taken for: another trip in this same mounted
  // route drops it. Cleared when the traveller leaves the day it opened on.
  const [heldPreset, setFixPreset] = createSignal<
    { tripId: string; chip: FixChip; stopId?: string } | undefined
  >();
  const fixPreset = () => {
    const held = heldPreset();
    return held && held.tripId === params.id ? { chip: held.chip, stopId: held.stopId } : undefined;
  };
  createEffect(
    () => {
      const t = trip();
      // Waits for the switch to answer; a signed-out or held query counts as answered.
      if (!fixPending() || !t || !fixKnown()) return undefined;
      return {
        t,
        fix: searchParams.fix,
        swap: typeof searchParams.swap === "string" ? searchParams.swap : undefined,
        on: fixOn(),
      };
    },
    (hit) => {
      if (!hit) return;
      const now = new Date();
      const chip = fixFromParam(hit.fix);
      const today = todayOf(hit.t, now);
      const taken =
        chip !== undefined &&
        hit.on &&
        today !== undefined &&
        fixChipsFor(hit.t, today.day.id, now) !== undefined &&
        (chip !== "closed" || !hit.swap || today.day.stops.some((s) => s.id === hit.swap));
      if (!taken) {
        // A plain link: `?swap=` then runs as it always has.
        setSearchParams({ fix: undefined }, { replace: true });
        return;
      }
      setFixPreset({ tripId: hit.t.id, chip, stopId: hit.swap });
      // Used up: a remount with the same link must not open the picker again.
      setSearchParams(
        {
          fix: undefined,
          swap: undefined,
          view: "day",
          day: String(today.day.dayNumber),
        },
        { replace: true },
      );
    },
  );

  // ---- Day (the live day screen) and Overview (everything below) ----
  //
  // What a plain link opens on is decided once per trip, when it first loads:
  // ticking the last stop of a day must not throw the traveller into Overview.
  const opening = createMemo((was: { id: string; dayId?: string } | undefined) => {
    const t = trip();
    if (!t) return undefined;
    if (was?.id === t.id) return was;
    return { id: t.id, dayId: openingDayId(t, new Date()) };
  });
  // A #fragment can only mean something in Overview. Read from the router:
  // on a link followed inside the app, `window.location` is still the page
  // that was left when this one decides.
  const location = useLocation();
  const hasFragment = () => location.hash.length > 1;
  const askedDayId = () => {
    const t = trip();
    return t ? dayIdFromParam(t, searchParams.day) : undefined;
  };
  const dayId = () => askedDayId() ?? opening()?.dayId ?? trip()?.days[0]?.id;
  /**
   * The view the link asks for and may have. `?view=left` (the leftovers walk)
   * is the owner's with the switch on; for anyone else it is a plain link.
   */
  const askedView = () =>
    allowedView(viewFromParam(searchParams.view), {
      owner: isOwner(),
      progressOn: tripProgressOn(),
    });
  // A co-planner's suggestion is announced with a plain link to the trip, and
  // only Overview shows it. So for an owner who may have some, a plain link
  // waits for the answer before it opens on anything: never long, never
  // offline, and never again once the trip is on screen.
  const linkSays = () =>
    askedView() !== undefined ||
    typeof searchParams.swap === "string" ||
    fixPending() ||
    hasFragment() ||
    askedDayId() !== undefined;
  const [waitedFor, setWaitedFor] = createSignal<string | undefined>();
  /** The trip whose suggestions are being asked for, while that can still change the answer. */
  const asking = createMemo(() =>
    isOwner() &&
    !!opening()?.dayId &&
    !linkSays() &&
    proposalsQuery.isPending &&
    proposalsQuery.fetchStatus === "fetching"
      ? trip()?.id
      : undefined,
  );
  createEffect(
    () => asking(),
    (tripId) => {
      if (!tripId) return undefined;
      const timer = setTimeout(() => setWaitedFor(tripId), SUGGESTIONS_WAIT_MS);
      return () => clearTimeout(timer);
    },
  );
  /**
   * The suggestions that wait for this viewer: the owner's all do, and so do
   * other people's for a co-planner the owner lets apply them.
   */
  const suggestionsWaiting = () => {
    const t = trip();
    if (!t || !mayApplySuggestions(t)) return 0;
    return proposals().filter(
      (p) => p.status === "pending" && (isOwner() || p.proposer?.id !== user()?.id),
    ).length;
  };

  // Which view a link with no `?view=` opens on is decided once per trip too,
  // from the link and the trip as they were then. A day that empties later
  // (its last stop removed) does not change the answer.
  const started = createMemo((was: { id: string; view: TripViewName } | undefined) => {
    const t = trip();
    if (!t) return was;
    if (was?.id === t.id) return was;
    if (asking() === t.id && waitedFor() !== t.id) return undefined;
    const asked = dayIdFromParam(t, searchParams.day);
    return {
      id: t.id,
      view: chooseView({
        suggestionsWaiting: isOwner() && suggestionsWaiting() > 0,
        pointsIntoOverview: typeof searchParams.swap === "string" || hasFragment(),
        askedDay: asked ? t.days.find((d) => d.id === asked) : undefined,
        openingDayId: opening()?.dayId,
      }),
    };
  });
  const view = createMemo((): TripViewName => {
    const t = trip();
    if (!t || !dayId()) return "overview";
    const begun = started();
    return askedView() ?? (begun?.id === t.id ? begun.view : "overview");
  });
  /**
   * The trip is here, but not yet what its link opens on. A walk's link waits
   * for the switch: it must not flash another view first.
   */
  const undecided = () =>
    !!trip() &&
    (fixPending() ||
      (searchParams.view === "left" && !progressKnown()) ||
      (!askedView() && !started()));

  // ---- comments read, for the count on the day screen ----
  const account = () => (holdsSession(!!user(), getAuthToken()) ? currentOfflineUserId() : null);
  const [readRev, setReadRev] = createSignal(0);
  const commentsShown = (newest: string) => {
    const accountId = account();
    if (!accountId) return;
    rememberRead(accountId, params.id!, newest);
    setReadRev((n) => n + 1);
  };
  const overviewWaiting = createMemo(() => {
    readRev();
    const accountId = account();
    return {
      suggestions: suggestionsWaiting(),
      // With nobody to remember it for, the count could never go away again.
      comments: accountId ? unreadCount(comments().comments, readUpTo(accountId, params.id!)) : 0,
    };
  });

  const showView = (next: TripViewName) => {
    // Leaving the day ends a link's preset: coming back must not open it again.
    if (next === "overview") setFixPreset(undefined);
    setSearchParams({ view: next, city: undefined });
  };
  /**
   * Another day, picked on the day screen. The view is written with it: the
   * traveller is on Day and stays there, whatever the day holds (nothing, or
   * a day spent travelling). Only a link opens such a day on Overview.
   */
  const showDay = (id: string) => {
    // Another day ends a link's preset too: coming back must not open it again.
    setFixPreset(undefined);
    const day = trip()?.days.find((d) => d.id === id);
    if (day) {
      setSearchParams(
        { day: String(day.dayNumber), view: "day", city: undefined },
        { replace: true },
      );
    }
  };

  /**
   * Writes a trip the server sent into the one copy this page reads, and
   * answers with the copy kept: never a lower version than the page holds.
   */
  const settle = (saved: Trip) => rememberTrip(queryClient, saved);
  /**
   * The day screen's saves. They write the same cached trip the Overview's
   * edits read their version from, so the two never hold different versions.
   */
  const dayApi: LiveDayApi = {
    fixDay: (i) => fixDayApi.fixDay(i),
    reorderStops: async (input) => settle(await tripEdits.reorder(input)),
    moveStop: async (input) => settle(await tripEdits.move(input)),
    removeStop: async (input) => {
      const gone = trip()
        ?.days.flatMap((d) => d.stops)
        .find((s) => s.id === input.stopId);
      const saved = settle(
        await tripEdits.remove({
          tripId: input.tripId,
          stopId: input.stopId,
          baseVersion: input.baseVersion,
        }),
      );
      // As Overview's remove does: a recommended place taken out is a signal.
      if (gone?.recommendationTrace) {
        void recordRecommendationEvents([
          {
            eventType: "RECOMMENDATION_EVENT_TYPE_REMOVED_FROM_TRIP",
            trace: gone.recommendationTrace,
            poiId: gone.poiId,
            tripId: saved.id,
          },
        ]);
      }
      return saved;
    },
    // The same call Overview's "Add another place" makes, for the trip's owner.
    addStop: async (input) => {
      const day = trip()?.days.find((d) => d.id === input.dayId);
      return settle(
        await tripEdits.add({
          tripId: input.tripId,
          dayId: input.dayId,
          baseVersion: input.baseVersion,
          afterStopId: input.afterStopId,
          stop: {
            id: crypto.randomUUID(),
            poiId: "",
            notes: "",
            orderIndex: day?.stops.length ?? 0,
            ...input.stop,
          },
        }),
      );
    },
    fetchTrip: async (id) => settle(await fetchTrip(id)),
    // An Unimplemented answer means the server lost them: hide both at once.
    setStopLocked: async (input) => {
      try {
        return settle(await setStopLocked(input));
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
      const day = trip()?.days.find((d) => d.id === input.dayId);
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
          tripTitle: trip()?.title,
          progressOn: tripProgressOn(),
        });
      }
    },
    isConflict: isTripConflict,
  };
  const markSaved = (stopId: string, status: StopMark) =>
    queryClient.setQueryData(["trips", "detail", params.id!], (old: Trip | undefined) =>
      old ? withStopMark(old, stopId, status) : old,
    );

  createEffect(
    () => trip(),
    (t) => {
      if (t?.id) cacheTripOffline(t);
    },
  );

  // A trip whose stops were all ticked before the server stamped days has no
  // finish: ask once per trip per page load, for the owner with the switch on.
  const healFinish = createFinishHeal({
    completeDay: (i) => tripProgressApi.completeDay(i),
    onFinished: (t, points) =>
      toastForFinish(
        { tripFinished: true, everyStop: false, points },
        { tripId: t.id, tripTitle: t.title, progressOn: true },
      ),
    reread: (id) => void dayApi.fetchTrip(id),
  });
  // Only a trip as the server sent it: a tick's own cache write looks
  // "nothing open, not finished" until the read that follows it lands.
  createEffect(
    () => {
      const t = trip();
      return t && !tripQuery.isFetching && isOwner() && tripProgressOn() && navigator.onLine
        ? t
        : undefined;
    },
    (t) => {
      if (t) void healFinish(t);
    },
  );

  // Everything below the day screen: its own chunk, its state kept here.
  const overview: TripPage = {
    tripId: () => params.id!,
    account,
    tripQuery,
    commentsQuery,
    comments,
    proposals,
    isOwner,
    progressOn: tripProgressOn,
    // The walk picks its city itself: an old `?city=` must not choose it.
    get onPickUp() {
      return isOwner() && tripProgressOn()
        ? () => {
            setSearchParams({ view: "left", city: undefined });
          }
        : undefined;
    },
    canSuggest,
    changes,
    shared,
    hasDay: () => !!dayId(),
    onDay: () => showView("day"),
    commentsShown,
    markStop: (input) => dayApi.markStop(input),
    markSaved,
    seenMarked: (ids) => {
      queryClient.setQueryData(tripKeys.detail(params.id!), (old: Trip | undefined) =>
        old ? withSeenStops(old, ids) : old,
      );
      void queryClient.invalidateQueries({ queryKey: tripKeys.detail(params.id!) });
      void queryClient.invalidateQueries({ queryKey: tripKeys.progress(params.id!) });
      void queryClient.invalidateQueries({ queryKey: tripKeys.list() });
    },
    reread: () => dayApi.fetchTrip(params.id!),
    editing,
    setEditing,
    suggesting,
    setSuggesting,
    conflict,
    setConflict,
    replacingStopID,
    setReplacingStopID,
    noteStopID,
    setNoteStopID,
    noteDraft,
    setNoteDraft,
  };

  // The day screen sits outside Overview's keyed block, which rebuilds on
  // every saved trip: a reorder must not remount the map.
  return (
    <Show
      // A `?fix=` link, and a walk's before the switch answers, are decided
      // before either view is drawn (see `undecided`).
      when={(view() === "day" || view() === "left") && !undecided() ? trip() : undefined}
      fallback={
        <main class="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <Show when={tripQuery.isLoading || undecided()}>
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
          <Show when={trip() && !undecided()}>
            <TripOverviewView page={overview} />
          </Show>
        </main>
      }
    >
      {(t) => (
        <TripDayView
          trip={t()}
          dayId={dayId()!}
          onDayChange={showDay}
          access={dayAccessOf(t(), holdsSession(!!user(), getAuthToken()))}
          api={dayApi}
          orderTools={stopOrder() === "new"}
          orderToolsKnown={stopOrder() !== "unknown"}
          loadPlaces={() => loadTripPlaces(t())}
          onTrip={() => {}}
          onMarkSaved={markSaved}
          onOverview={() => showView("overview")}
          overviewWaiting={overviewWaiting()}
          aboveTabBar={!!user()}
          fixPreset={fixPreset()}
          leftovers={
            view() === "left"
              ? {
                  city: cityFromParam(searchParams.city),
                  onCity: (key) => {
                    setSearchParams({ city: key }, { replace: true });
                  },
                }
              : undefined
          }
        />
      )}
    </Show>
  );
}
