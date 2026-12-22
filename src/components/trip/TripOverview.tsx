/* ============================================================
   A trip's Overview: the whole plan, its people and its lists.

   Its own chunk, because a trip usually opens on the live day
   (see TripDayView). What it shares with the page is `TripPage`;
   everything only Overview needs is imported here.
   ============================================================ */

import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Loading,
  Show,
  untrack,
} from "solid-js";
import { useNavigate } from "@solidjs/router";
import { AlertTriangle, Plus, Sparkles } from "~/ui/icons";
import TripChecklists from "~/components/trip/TripChecklists";
import {
  type useTrip,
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
import { replaceEqualDeep, useQueryClient } from "@tanstack/solid-query";
import TripPlanPanel from "~/components/trip/TripPlanPanel";
import { TripStayTransport } from "~/components/trip/StayTransportSection";
import type { DayStart } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { useUserSubscription } from "~/lib/api/billing";
import { canUsePro } from "~/lib/subscription";
import {
  recordRecommendationEvents,
  type RecommendationEventName,
} from "~/lib/api/recommendations";
import PlacePicker from "~/components/trip/PlacePicker";
import TripHero from "~/components/trip/TripHero";
import TripProgressLine from "~/components/trip/TripProgressLine";
import {
  beenHereLabel,
  dayIdOfStop,
  earnedLine,
  progressLine,
  progressOf,
  stampOf,
  finishesTrip,
} from "~/lib/trips/progress";
import SeenBeforeLine from "~/components/trip/SeenBeforeLine";
import { useTripProgressExtras, tripProgressApi } from "~/lib/api/trip-progress";
import { toastForFinish } from "~/lib/trips/mark-toast";
import { celebrateUnlocks, achievementKeys } from "~/lib/api/achievements";
import { TRIP_EDIT_UNDO_TTL_MS } from "~/lib/trips/apply-trip-edit";
import { noteTripProgressOff } from "~/lib/api/entitlements";
import { lazyChunk } from "~/lib/lazyChunk";
import { useTripTracking } from "~/lib/api/trip-capability";
import { deleteTripWithUndo } from "~/lib/trips/delete-with-undo";
import TripPreferences from "~/components/trip/TripPreferences";
import TripDaySection from "~/components/trip/TripDaySection";
import { highlightOf } from "@/lib/trips/edit-highlights";
import TripStopRow from "~/components/trip/TripStopRow";
import { CheckSourceNote } from "~/components/itinerary/LazyCheck";
import HowWasIt from "~/components/ranking/HowWasIt";
import TripLegRow from "~/components/trip/TripLegRow";
import TripMoney from "~/components/TripMoney";
import LocalWeather from "~/components/LocalWeather";
import TripGlobe from "~/components/features/Globe/TripGlobe";
import { Alert, AlertDescription, AlertTitle } from "~/ui/alert";
import { Button } from "~/ui/button";
import { colorForMapDay } from "~/lib/theme-colors";
import type { POI } from "~/lib/api/types";
import TripSharePanel from "~/components/social/TripSharePanel";
import TripMembersBar from "~/components/trip/TripMembersBar";
import TripProposals from "~/components/trip/TripProposals";
import TripComments from "~/components/trip/TripComments";
import type { flattenCommentPages, useTripComments } from "~/lib/api/trip-comments";
import {
  useProposeTripChange,
  type SuggestedChange,
  type TripProposal,
} from "~/lib/api/trip-proposals";
import { useAuth } from "~/contexts/AuthContext";
import type { StopMark } from "~/lib/api/gamification";
import { showToast } from "~/lib/toast-store";
import { tripHasEnded } from "~/lib/recap/recap";
import { FindFlightsButton } from "~/components/flights/FindFlightsDialog";
import { planApi } from "~/lib/api/trip-plan";
import { mapTrip } from "~/lib/api/trips";
import { Code, ConnectError } from "@connectrpc/connect";
import TripViewSwitch from "~/components/trip/TripViewSwitch";
import { createOnline } from "~/components/liveday/online";
import FixChips, { useFixDay } from "~/components/fixday/FixChips";
import { todayOf } from "~/lib/dashboard/today";
import { fixChipsFor } from "~/lib/fixday/eligible";
import { createTripMarks, sharedMarksOptions } from "~/components/liveday/trip-marks";
import type { LiveDayApi } from "~/components/liveday/types";
import { newestComment } from "~/lib/trips/comments-read";
import { planOf } from "~/lib/trips/live-day-host";

// Opened on demand from the More menu, so their code loads only when asked for.
const RenameTripDialog = lazyChunk(() => import("~/components/trip/RenameTripDialog"));
const DeleteTripDialog = lazyChunk(() => import("~/components/trip/DeleteTripDialog"));
const FinishTripDialog = lazyChunk(() => import("~/components/trip/FinishTripDialog"));
const TripHistorySheet = lazyChunk(() => import("~/components/trip/TripHistorySheet"));

/** What the page keeps for Overview: queries, and state that outlives a look at Day. */
export interface TripPage {
  tripId: () => string;
  /** Who is signed in on this device, by the session's own token. */
  account: () => string | null;
  tripQuery: ReturnType<typeof useTrip>;
  commentsQuery: ReturnType<typeof useTripComments>;
  comments: () => ReturnType<typeof flattenCommentPages>;
  proposals: () => TripProposal[];
  isOwner: () => boolean;
  /** Trip progress: the server's switch. */
  progressOn: () => boolean;
  /** Pick up where the owner left off. Given only to the owner with the switch on. */
  onPickUp?: () => void;
  canSuggest: () => boolean;
  changes: () => "direct" | "suggest" | "none";
  shared: () => boolean;
  /** Whether the trip has a day to show on the day screen. */
  hasDay: () => boolean;
  onDay: () => void;
  /** The comments up to this one are on screen, so they are read. */
  commentsShown: (newest: string) => void;
  markStop: LiveDayApi["markStop"];
  markSaved: (stopId: string, mark: StopMark) => void;
  /** A bulk "Mark them seen" landed: these stops are done, from history. */
  seenMarked: (stopIds: string[]) => void;
  reread: () => Promise<unknown>;
  editing: () => boolean;
  setEditing: (on: boolean) => void;
  suggesting: () => boolean;
  setSuggesting: (on: boolean) => void;
  conflict: () => boolean;
  setConflict: (on: boolean) => void;
  replacingStopID: () => string | null;
  setReplacingStopID: (id: string | null) => void;
  noteStopID: () => string | null;
  setNoteStopID: (id: string | null) => void;
  noteDraft: () => string | undefined;
  setNoteDraft: (text: string | undefined) => void;
}

export default function TripOverview(props: { page: TripPage }) {
  const page = untrack(() => props.page);
  const {
    tripQuery,
    commentsQuery,
    comments,
    proposals,
    isOwner,
    canSuggest,
    changes,
    shared,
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
  } = page;
  const trip = () => tripQuery.data;
  createEffect(
    () => (trip() && shared() ? newestComment(comments().comments) : undefined),
    (newest) => {
      if (newest) page.commentsShown(newest);
    },
  );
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
  const propose = useProposeTripChange();

  const [sharing, setSharing] = createSignal(false);
  const [removeConfirmID, setRemoveConfirmID] = createSignal<string | null>(null);
  // Kept here, not in its row: a conflict refetch rebuilds every row.
  const [removeDayConfirmID, setRemoveDayConfirmID] = createSignal<string | null>(null);
  // Only which dialog is open is kept; each gets the trip from the query, so a
  // retry after a conflict sends the refetched version.
  const [dialog, setDialog] = createSignal<"rename" | "history" | "delete" | null>(null);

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

  const suggest = async (change: SuggestedChange, onDone?: () => void) => {
    try {
      const p = await propose.mutate({
        tripId: page.tripId(),
        baseVersion: version(),
        change,
      });
      onDone?.();
      showToast({
        id: `suggested-${p.id}`,
        title: "Suggestion sent to the planner",
      });
    } catch {
      showToast({
        id: `suggest-failed-${page.tripId()}`,
        title: "Couldn't send that suggestion",
      });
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

  const onMutationError = (err: unknown) => {
    if (isTripConflict(err)) {
      setConflict(true);
      void tripQuery.refetch();
    }
  };

  const saveNote = async (stop: TripStop, note: string): Promise<boolean> => {
    try {
      await setStopNote.mutate({
        tripId: page.tripId(),
        stopId: stop.id,
        note,
        baseVersion: version(),
      });
      return true;
    } catch (err) {
      onMutationError(err);
      // A conflict has its banner; anything else needs saying.
      if (!isTripConflict(err)) {
        showToast({
          id: `note-failed-${stop.id}`,
          title: "Could not save the note. Try again.",
        });
      }
      return false;
    }
  };

  const addDayAtEnd = () => {
    const last = trip()?.days.at(-1);
    void addDay
      .mutate({
        tripId: page.tripId(),
        baseVersion: version(),
        afterDayId: last?.id,
      })
      .catch(onMutationError);
  };

  const removeDayById = (day: TripDay) => {
    // A mutation holds the writes made in the same frame until it settles;
    // land the closed confirmation first so it does not wait on the server.
    flush();
    void removeDay
      .mutate({ tripId: page.tripId(), dayId: day.id, baseVersion: version() })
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

  const moveStop = (day: TripDay, index: number, dir: -1 | 1) => {
    const ids = day.stops.map((s) => s.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    if (!isOwner()) {
      void suggest({
        kind: "moveStop",
        stopId: ids[index],
        toDayId: day.id,
        toIndex: j,
      });
      return;
    }
    [ids[index], ids[j]] = [ids[j], ids[index]];
    reorder
      .mutate({
        tripId: page.tripId(),
        dayId: day.id,
        orderedStopIds: ids,
        baseVersion: version(),
      })
      .catch(onMutationError);
  };

  const renameStop = (stop: TripStop, name: string) => {
    if (name === stop.name || !name.trim()) return;
    rename
      .mutate({
        tripId: page.tripId(),
        stopId: stop.id,
        name,
        baseVersion: version(),
      })
      .catch(onMutationError);
  };

  const retimeStop = (stop: TripStop, startMinute?: number, durationMinutes?: number) => {
    editDur
      .mutate({
        tripId: page.tripId(),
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
        tripId: page.tripId(),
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
      .mutate({
        tripId: page.tripId(),
        dayId: day.id,
        baseVersion: version(),
        stop,
      })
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
      .mutate({ tripId: page.tripId(), stop, baseVersion: version() })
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
      .mutate({
        tripId: page.tripId(),
        currentStop: stop,
        baseVersion: version(),
        replacement,
      })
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
        tripId: page.tripId(),
        rating,
      },
    ]);
  };

  const online = createOnline();
  // Walked or skipped. The same ticks the day screen holds: one that waits on
  // the device shows here too, and a choice made here takes its place.
  const marks = createTripMarks({
    tripId: () => page.tripId(),
    accountId: page.account,
    ...sharedMarksOptions,
    may: () => !!trip() && isOwner(),
    online,
    mark: (input) => page.markStop(input),
    onSaved: page.markSaved,
    reread: () => page.reread(),
  });
  // Overview is drawn anew when the plan changes, and only then: a tick, sent,
  // kept or tried again, must not empty what is being written further down.
  // So the rows below get their ticks one by one.
  const plan = createMemo((was: Trip | undefined) => {
    const t = trip();
    return t && replaceEqualDeep(was, planOf(t));
  });
  // Read from the live trip and the shown ticks, never from the keyed plan,
  // which holds no marks: the count moves with a tick before the server answers.
  const progress = createMemo(() => {
    const t = trip();
    if (!t) return undefined;
    const p = progressOf(t, (id, server) => marks.shown(id, server));
    const now = new Date();
    return { left: p.left, line: progressLine(p, now), stamp: stampOf(t, p, now) };
  });
  const extras = useTripProgressExtras(page.tripId, () => page.progressOn() && isOwner());
  const serverMarks = createMemo(
    () => new Map(trip()?.days.flatMap((d) => d.stops.map((s) => [s.id, s.mark ?? "open"]))),
  );
  const markOf = (stopId: string): StopMark =>
    marks.shown(stopId, serverMarks().get(stopId) ?? "open");
  // Open or skipped stops the owner has seen on another trip.
  const seenBefore = createMemo(() => {
    if (!extras.isSuccess || !page.progressOn() || !isOwner()) return new Map<string, string>();
    const here = serverMarks();
    return new Map(
      (extras.data?.seenBefore ?? [])
        .filter((s) => here.has(s.stopId) && markOf(s.stopId) !== "done")
        .map((s) => [s.stopId, beenHereLabel(s.visitedAt)] as const),
    );
  });
  // An unsent reopen must not keep saying "Seen before"; nor the switch off, nor anyone but the owner.
  const fromHistoryOf = (stopId: string): boolean =>
    page.progressOn() &&
    isOwner() &&
    markOf(stopId) === "done" &&
    trip()?.days.some((d) => d.stops.some((s) => s.id === stopId && s.fromHistory)) === true;
  const [seenBusy, setSeenBusy] = createSignal(false);
  const [askingFinish, setAskingFinish] = createSignal(false);
  const markSeen = async () => {
    const t = trip();
    if (!t || seenBusy()) return;
    setSeenBusy(true);
    try {
      await marks.flush();
      const res = await tripProgressApi.markSeen({
        tripId: t.id,
        stopIds: [...seenBefore().keys()],
      });
      marks.drop(res.markedStopIds);
      if (res.markedStopIds.length > 0) page.seenMarked(res.markedStopIds);
      celebrateUnlocks(res.unlocked);
      if (res.unlocked.length > 0) {
        void queryClient.invalidateQueries({ queryKey: achievementKeys.all });
      }
      if (res.markedStopIds.length > 0) {
        const undo = () => {
          for (const id of res.markedStopIds) {
            const dayId = trip() ? dayIdOfStop(trip()!, id) : undefined;
            if (dayId) marks.set(dayId, id, "open");
          }
        };
        showToast({
          id: `seen-${t.id}`,
          title: `${res.markedStopIds.length} marked seen`,
          ttlMs: TRIP_EDIT_UNDO_TTL_MS,
          action: { label: "Undo", run: undo },
        });
        toastForFinish(res, { tripId: t.id, tripTitle: t.title, progressOn: true });
      } else {
        void extras.refetch();
      }
    } catch (err) {
      if (!noteTripProgressOff(queryClient, err)) {
        showToast({
          id: `seen-${t.id}`,
          title: "We couldn't mark those places. Nothing was changed.",
        });
      }
    } finally {
      setSeenBusy(false);
    }
  };
  /** Undo cannot take the Finished stamp back, so a tap that would finish the trip asks first. */
  const askOrMarkSeen = () => {
    const t = trip();
    if (t && finishesTrip(t, [...seenBefore().keys()], (id, server) => marks.shown(id, server))) {
      setAskingFinish(true);
    } else void markSeen();
  };
  const dayWithMarks = (day: TripDay): TripDay => ({
    ...day,
    completedAt: trip()?.days.find((d) => d.id === day.id)?.completedAt,
    stops: day.stops.map((s) => ({ ...s, mark: markOf(s.id) })),
  });
  const ended = () => {
    const t = trip();
    return !!t && tripHasEnded(t);
  };

  // Fix my day. The controller is held here, outside the keyed block below, so
  // the result row, Undo and a retry in flight survive the plan being drawn
  // anew when the fixed trip lands in the cache.
  //
  // Each host (this, the Today band, the live day) owns its own controller. The
  // inline result row and its Undo are lost on a switch of view; the toast still
  // offers Undo, and a second run of the same fix is answered by the server's
  // Aborted.
  const lastTrip = createMemo((was: Trip | undefined) => trip() ?? was);
  /**
   * Today's day and the reader's role on it, worked out once from the plan and
   * read both where the chips are drawn and by a tap. So the chips stay with the
   * day they were drawn under: a tap after midnight sends that day (the server
   * answers with its not-today line), and an owner's tap is never a suggestion.
   */
  const fixToday = createMemo(
    () => {
      const t = plan();
      if (!t) return undefined;
      const now = new Date();
      const day = todayOf(t, now)?.day;
      const role = day ? fixChipsFor(t, day.id, now) : undefined;
      return day && role ? { dayId: day.id, role } : undefined;
    },
    { equals: (a, b) => a?.dayId === b?.dayId && a?.role === b?.role },
  );
  const fix = useFixDay({
    trip: () => lastTrip()!,
    dayId: () => fixToday()?.dayId ?? "",
    // No fallback: with no role the chips are not drawn, and a tap does nothing.
    role: () => fixToday()?.role,
    online,
    flush: marks.flush,
    dropTicks: marks.drop,
  });
  const fixSlotFor = (day: TripDay) => {
    const today = fixToday();
    return today?.dayId === day.id ? (
      <FixChips fix={fix} role={today.role} online={online()} class="no-print mt-4" />
    ) : undefined;
  };
  return (
    <>
      <Show when={plan()} keyed>
        {(t) => (
          <>
            <Show when={page.hasDay()}>
              <TripViewSwitch class="mb-4" onDay={page.onDay} />
            </Show>
            <TripHero
              trip={t}
              tripId={page.tripId()}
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

            <Show when={page.progressOn() ? progress() : undefined}>
              {(p) => (
                <TripProgressLine
                  line={p().line}
                  stamp={p().stamp}
                  left={p().left}
                  earned={extras.isSuccess ? earnedLine(extras.data?.earned ?? []) : undefined}
                  onPickUp={page.onPickUp}
                />
              )}
            </Show>

            <Show when={ended()}>
              <a
                href={`/recap/trip/${page.tripId()}`}
                class="loci-card mb-4 flex items-center gap-3 p-4 transition-colors hover:bg-muted/60"
              >
                <Sparkles class="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <span class="min-w-0 flex-1">
                  <span class="block font-medium">Your trip recap</span>
                  <span class="block text-sm text-muted-foreground">
                    The places, the kilometres and what Lugarly learned about your taste.
                  </span>
                </span>
                <span class="text-sm font-medium text-primary">See it</span>
              </a>
            </Show>

            <TripMembersBar
              trip={t}
              currentUserId={user()?.id}
              suggesting={canSuggest() ? suggesting() : undefined}
              onToggleSuggest={() => setSuggesting(!suggesting())}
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
              tripId={page.tripId()}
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

            <SeenBeforeLine
              count={seenBefore().size}
              busy={seenBusy()}
              online={online()}
              onMark={askOrMarkSeen}
            />
            <Show when={askingFinish()}>
              <Loading>
                <FinishTripDialog
                  open
                  onClose={() => setAskingFinish(false)}
                  onConfirm={() => {
                    setAskingFinish(false);
                    void markSeen();
                  }}
                />
              </Loading>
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
                    day={dayWithMarks(day)}
                    tripCityName={t.cityName}
                    dayStart={dayStartFor(day.id)}
                    onRemoveDay={dayControls() ? () => removeDayById(day) : undefined}
                    removeConfirming={removeDayConfirmID() === day.id}
                    onRemoveConfirming={(open) => setRemoveDayConfirmID(open ? day.id : null)}
                    removeDayDisabled={t.days.length <= 1 || removeDay.isPending}
                    dotColor={colorForMapDay(day.dayNumber - 1)}
                    fixSlot={fixSlotFor(day)}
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
                            mark={markOf(stop.id)}
                            seenBefore={seenBefore().get(stop.id)}
                            fromHistory={fromHistoryOf(stop.id)}
                            index={i()}
                            isFirst={i() === 0}
                            isLast={i() === day.stops.length - 1}
                            editing={stopControls()}
                            changes={changes()}
                            highlight={highlightOf(t.id, stop.id)}
                            dotColor={colorForMapDay(day.dayNumber - 1)}
                            replacing={replacingStopID() === stop.id}
                            removeConfirming={removeConfirmID() === stop.id}
                            onMove={(dir) => moveStop(day, i(), dir)}
                            onRename={(name) => renameStop(stop, name)}
                            onRetime={(start, duration) => retimeStop(stop, start, duration)}
                            onToggleReplace={() =>
                              setReplacingStopID(replacingStopID() === stop.id ? null : stop.id)
                            }
                            onRemove={() => removeStop(stop)}
                            onCancelRemove={() => setRemoveConfirmID(null)}
                            onOutcome={(eventType, rating) =>
                              recordStopOutcome(stop, eventType, rating)
                            }
                            onMark={
                              isOwner() ? (mark) => marks.set(day.id, stop.id, mark) : undefined
                            }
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
              <TripChecklists tripId={page.tripId()} />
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
    </>
  );
}
