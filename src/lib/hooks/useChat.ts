import { createSignal, createMemo, onCleanup, onSettled } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import { detectDomain, useGetChatSessionsQuery } from "~/lib/api/llm";
import { stripPromptWrapper } from "~/lib/api/prompt-wrapper";
import { createStreamingSession, streamingService } from "~/lib/chat-stream";
import { newRequestId, responseHasContent } from "~/lib/streaming-service";
import type { TravelProfile } from "~/components/chat";
import { useUserLocation } from "~/contexts/LocationContext";
import { useDefaultSearchProfile, useSearchProfiles } from "~/lib/api/profiles";
import { useSaveItineraryMutation } from "~/lib/api/itineraries";
import { logger } from "~/lib/logger";
import { getCompletionMessage } from "~/lib/chat/completion-message";
import {
  initialMuseState,
  museSettleDelay,
  nextMuseState,
  type MuseInput,
  type MuseState,
} from "~/lib/chat/museState";
import { useAppQuery } from "../api/authed-query";
import { startErrorMessage } from "~/lib/errors";
import { looksLikeWatchRequest } from "~/lib/chat/watchIntent";
import {
  browserTimeZone,
  invalidateWatches,
  toChatMessage,
  watchApi,
  type WatchProposal,
} from "~/lib/api/watches";
import type { ConversationMessage } from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import type {
  ActionProposal,
  HotelComparisonReport,
  LociStreamEvent,
  TripCandidate,
} from "~/lib/streaming/chatStream";
import { rememberTrip, tripKeys, type Trip } from "~/lib/api/trips";
import { foldHotelEvent, isFoldedProposal } from "~/lib/chat/hotel-report-messages";
import type { StayAdded } from "~/lib/hotels/stay-from-report";
import type { TripNoticeData } from "~/components/chat/TripNotice";
import {
  HANDLED_MESSAGE,
  foldTripMessages,
  noticeFor,
  startsSearch,
  withoutNotice,
  type ThreadTurn,
} from "~/lib/chat/trip-turn";
import { createRetryIds, retryKey } from "~/lib/streaming/retry-id";
import { applyTripEdit } from "~/lib/trips/apply-trip-edit";
import { toTripEditView, type TripEditView } from "~/lib/trips/trip-edit";

export interface ChatMessage {
  id: string;
  /**
   * "watch-proposal" renders a standing-task card instead of a bubble;
   * "trip-action" a change the planner proposes to the chat's trip;
   * "hotel-report" a comparison of hotel links the traveller pasted;
   * "trip-edit" an AI edit the server applied to a trip; "trip-pick" the
   * trips a message could mean; "notice" a trip turn that got no answer.
   */
  type:
    | "user"
    | "assistant"
    | "error"
    | "watch-proposal"
    | "trip-action"
    | "hotel-report"
    | "trip-edit"
    | "trip-pick"
    | "notice";
  content: string;
  timestamp: Date;
  hasItinerary?: boolean;
  streamingData?: any;
  showResults?: boolean;
  /** true only while this message is being streamed (drives typewriter). */
  streaming?: boolean;
  /** "proactive" when the agent posted without a user turn; else a reply. */
  origin?: "reply" | "proactive";
  /** Caption above a proactive bubble: "Standing task", "Briefing · 07:00". */
  sourceLabel?: string;
  /** Set on "watch-proposal" messages: what ProposeWatch understood. */
  watchProposal?: WatchProposal;
  /** Set on "trip-action" messages: the change the planner proposes. */
  tripAction?: ActionProposal;
  /** Set on "hotel-report" messages: the comparison itself. */
  hotelReport?: HotelComparisonReport;
  /** The choose_stay proposal for the report's hotels, when a trip was found. */
  stayProposal?: ActionProposal;
  /** Set once one of the report's hotels is a trip's stay. */
  stayAdded?: StayAdded;
  /** Set on "trip-edit" messages. Carries bigints: never stored. */
  tripEdit?: TripEditView;
  /** Set on "trip-pick" messages; `pickedTripId` once a trip is picked and sent. */
  tripPick?: { title: string; candidates: TripCandidate[]; pickedTripId?: string };
  /** Set on "notice" messages. */
  notice?: TripNoticeData;
  /** The message was sent again as a search from this card or notice. */
  searchedInstead?: boolean;
  // What the turn's request was sent with, on its trip-edit, trip-pick and
  // notice messages: what Search instead, a pick and Try again re-send.
  requestId?: string;
  requestText?: string;
  requestIntent?: "search";
  /** The trip sent, or null for none. */
  requestTripId?: string | null;
  /** The pick card the request was made from. */
  requestPickId?: string;
}

/** One send's state, kept in plain fields: its events and its end read them in the same frame. */
interface Turn extends ThreadTurn {
  beforeId: string;
  /** The retry key, when `retryIds` gave the id (a typed message, and its Try again). */
  key?: string;
  sawComplete: boolean;
  /** An edit or pick card was drawn. */
  tripCards: boolean;
  noticed: boolean;
  /** An event other than an error has reached this send: its request is answered. */
  heard: boolean;
  /**
   * The connection dropped after an edit, pick or proposal card: the turn did
   * answer, and ends as a complete would.
   */
  answered: boolean;
  proposed: number;
  reported: boolean;
}

interface SendOptions {
  intent?: "search";
  /** null sends no trip; undefined sends the chat's own. */
  tripId?: string | null;
  /** A new id when absent. */
  requestId?: string;
  /** A typed message: its bubble goes in the thread and the composer empties. */
  userBubble?: boolean;
  pickId?: string;
}

const MAX_LOCAL_SESSIONS = 10;
const PROFILE_ICONS = ["🎒", "🍽️", "👨‍👩‍👧‍👦", "🎨", "📸", "🏔️", "🌴", "🏛️"];

export { getCompletionMessage };

/**
 * Where this chat renders its runs: the result lands inline here, not on the
 * run's /itinerary url, so RunWatcher must not toast it while you are here.
 * /chat carries no session param, so the path alone names the page.
 */
const chatHostPath = (): string =>
  typeof window === "undefined" ? "/chat" : window.location.pathname;

const welcomeMessage = (profile: string): ChatMessage => ({
  id: "welcome",
  type: "assistant",
  content: `Hello! I'm your AI travel assistant. I'll help you discover amazing places and create personalized itineraries based on your preferences.\n\nCurrently using your "${profile}" profile. What would you like to explore today?`,
  timestamp: new Date(),
  hasItinerary: false,
});

const progressLabel = (updated: any) => {
  if ("general_city_data" in updated.data && updated.data.general_city_data) {
    return `Found information about ${updated.data.general_city_data.city}...`;
  }
  if (updated.domain === "accommodation") return "Finding hotels...";
  if (updated.domain === "dining") return "Searching restaurants...";
  if (updated.domain === "activities") return "Discovering activities...";
  return "Creating your itinerary...";
};

/**
 * All /chat state + actions. The route only wires this into the view components.
 */
export function useChat(
  opts: {
    tripId?: () => string | undefined;
    /**
     * The chat sits inside another page (the itinerary's Ask Loci). That page
     * owns the stored streaming session and the recent-conversations list, so
     * this chat reads and writes neither.
     */
    embedded?: boolean;
    /**
     * An AI edit was applied to a trip, or undone: the trip as it now is.
     * Not called once this chat is gone, though a toast's Undo can still run.
     */
    onTripEdited?: (trip: Trip) => void;
  } = {},
) {
  const queryClient = useQueryClient();
  const keepStreaming = (key: string, value: unknown) => {
    if (!opts.embedded) sessionStorage.setItem(key, JSON.stringify(value));
  };

  const [messages, setMessages] = createSignal<ChatMessage[]>([]);
  const [currentMessage, setCurrentMessage] = createSignal("");
  const [isLoading, setIsLoading] = createSignal(false);
  const [sessionId, setSessionId] = createSignal<string | null>(null);
  const [selectedProfileId, setSelectedProfileId] = createSignal<string | undefined>(undefined);
  const [showProfileSelector, setShowProfileSelector] = createSignal(false);
  const [selectedSession, setSelectedSession] = createSignal<any>(null);
  const [streamingSession, setStreamingSession] = createSignal<any>(null);
  // This hook's own run, so Stop can name it before the server mints a session id.
  let activeRequestId = "";
  const [streamProgress, setStreamProgress] = createSignal("");
  const [expandedResults, setExpandedResults] = createSignal<Set<string>>(new Set());
  const [localSessionsVersion, setLocalSessionsVersion] = createSignal(0);
  // id of the assistant message currently being streamed into (live render).
  const [streamingMessageId, setStreamingMessageId] = createSignal<string | null>(null);

  // Muse header avatar state (src/lib/chat/museState.ts). The reducer is pure;
  // the settle timer that ends a celebration or a snag lives here.
  const [muse, setMuse] = createSignal<MuseState>(initialMuseState);
  let museTimer: ReturnType<typeof setTimeout> | undefined;
  // The state as last dispatched. The signal's write is staged, and a stream
  // event and the run's completion are dispatched in the same frame, so the
  // reducer steps from this rather than from a `muse()` that has not caught up.
  let museNow: MuseState = initialMuseState;
  const dispatchMuse = (input: MuseInput) => {
    const prev = museNow;
    const next = nextMuseState(prev, input);
    if (next === prev) return;
    museNow = next;
    setMuse(next);
    if (next.phase === prev.phase) return;
    clearTimeout(museTimer);
    const delay = museSettleDelay(next.phase);
    if (delay !== null) museTimer = setTimeout(() => dispatchMuse({ kind: "settle" }), delay);
  };
  onCleanup(() => clearTimeout(museTimer));

  const { userLocation } = useUserLocation() as any;
  // Read when a message is sent, not once as the hook is set up: a location
  // that arrives after the page opened is then the one the search uses.
  const requestLocation = () => ({
    userLat: userLocation()?.latitude || 38.7223,
    userLon: userLocation()?.longitude || -9.1393,
  });

  const defaultProfileQuery = useDefaultSearchProfile();
  const searchProfilesQuery = useSearchProfiles();
  const saveItineraryMutation = useSaveItineraryMutation();

  /** Real profiles from the API, mapped to the sidebar's display shape. */
  const profiles = createMemo<TravelProfile[]>(() =>
    (searchProfilesQuery.data || []).map((p, i) => ({
      id: p.id,
      name: p.profile_name,
      icon: PROFILE_ICONS[i % PROFILE_ICONS.length],
      description: p.is_default ? "Default profile" : "Search profile",
    })),
  );

  /** Effective profile id sent to the backend (chosen, else default). */
  const activeProfileId = () => selectedProfileId() ?? defaultProfileQuery.data?.id;
  const activeProfileName = () =>
    profiles().find((p) => p.id === activeProfileId())?.name || "Default";

  const selectProfileByName = (name: string) => {
    const match = profiles().find((p) => p.name === name);
    if (match) setSelectedProfileId(match.id);
    setShowProfileSelector(false);
  };

  const chatSessionsQuery = useAppQuery(() => useGetChatSessionsQuery(activeProfileId()));

  /** API sessions merged with the local fallback list (local de-duped). */
  const sessions = () => {
    localSessionsVersion(); // reactive dependency
    const apiSessions = chatSessionsQuery.data || [];
    try {
      const localSessions = JSON.parse(localStorage.getItem("localChatSessions") || "[]");
      if (!chatSessionsQuery.isError && apiSessions.length > 0) {
        const apiIds = new Set(apiSessions.map((s) => s.id));
        const uniqueLocal = localSessions.filter((s: any) => !apiIds.has(s.id));
        return [...apiSessions, ...uniqueLocal];
      }
      if (localSessions.length > 0) return localSessions;
    } catch (error) {
      logger.warn("Failed to load local sessions:", error);
    }
    return apiSessions;
  };

  // Clear only the *streaming* keys on mount — never the session list (wiping
  // localChatSessions here made recent conversations vanish on every load).
  if (!opts.embedded) {
    sessionStorage.removeItem("currentStreamingSession");
    sessionStorage.removeItem("completedStreamingSession");
  }
  // The welcome line, once the page has settled. Only into an empty thread:
  // a question handed over as the page opens may already have been sent by
  // then, and its messages must not be replaced.
  onSettled(() => {
    if (opts.embedded) return;
    const welcome = welcomeMessage(activeProfileName());
    setMessages((prev) => (prev.length ? prev : [welcome]));
  });

  const appendMessage = (msg: ChatMessage) => setMessages((prev) => [...prev, msg]);
  const patchMessage = (id: string, partial: Partial<ChatMessage>) =>
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, ...partial } : m)));

  // Proposals arrive as their own events; each becomes a card in the thread.
  // A resumed stream can replay one, so a card already shown is not added twice.
  //
  // A hotel comparison is its turn's whole answer: the report is one message,
  // and the choose_stay proposal that follows rides on it instead of becoming
  // a second card (lib/chat/hotel-report-messages.ts).
  //
  // An AI trip edit or a trip pick is a card of its own, keyed by the turn's
  // request id (lib/chat/trip-turn.ts); the edit is applied as it arrives.
  const onStreamEvent = (event: LociStreamEvent, t: Turn) => {
    if (t !== liveTurn) return;
    dispatchMuse(event);
    if (startsSearch(event)) t.sawSearch = true;
    // The same words typed again reuse a failed send's id: once that request
    // is answered, the notice the failure left (and its Try again) goes.
    if (event.kind !== "error" && !t.heard) {
      t.heard = true;
      setMessages((prev) => withoutNotice(prev, t.requestId));
    }
    if (event.kind === "complete") {
      t.sawComplete = true;
      if (t.key) {
        retryIds.settled(t.key);
        retryKeys.delete(t.requestId);
      }
    }
    if (event.kind === "action_proposal" || event.kind === "hotel_comparison") {
      // Folded inside the update, so it works on the thread with every earlier
      // write of this frame applied, not on a `messages()` that lags them.
      setMessages((prev) => {
        const next = foldHotelEvent(prev, event);
        if (event.kind === "hotel_comparison") t.reported = true;
        else if (!isFoldedProposal(next, event.proposal.id)) t.proposed++;
        return next;
      });
      return;
    }
    if (event.kind === "trip_edit" || event.kind === "trip_pick") {
      t.tripCards = true;
      // Applied before its card is drawn: the card's Undo reads what apply set up.
      if (event.kind === "trip_edit") {
        applyTripEdit(queryClient, toTripEditView(event.edit, event.message, t.requestId), {
          onTrip,
        });
      }
      setMessages((prev) => foldTripMessages(prev, event, t));
      return;
    }
    if (event.kind !== "error") return;
    // An edit, pick or proposal card answered before the connection dropped:
    // nothing to try again.
    if (event.transport && (t.tripCards || t.proposed > 0)) {
      t.answered = true;
      return;
    }
    if (!noticeFor(event, t.sawSearch)) return;
    t.noticed = true;
    if (t.key) retryIds.failed(t.key);
    setMessages((prev) => foldTripMessages(prev, event, t));
  };

  /** One of a report's hotels is now a trip's stay: the card's buttons are done. */
  const settleHotelReport = (messageId: string, added: StayAdded, trip: Trip | undefined) => {
    if (trip) rememberTrip(queryClient, trip);
    else {
      void queryClient.invalidateQueries({ queryKey: tripKeys.detail(added.tripId) });
      void queryClient.invalidateQueries({ queryKey: tripKeys.list() });
    }
    patchMessage(messageId, { stayAdded: added });
  };

  /** ApplyTripAction succeeded: the card gives way to the confirmation. */
  const applyTripAction = (
    messageId: string,
    trip: Trip | undefined,
    confirmation?: ConversationMessage,
  ) => {
    if (trip) rememberTrip(queryClient, trip);
    setMessages((prev) => {
      const rest = prev.filter((m) => m.id !== messageId);
      return confirmation ? [...rest, toChatMessage(confirmation)] : rest;
    });
  };

  /** "Not now": the card goes (the server was told by the card). */
  const dismissTripAction = (messageId: string) =>
    setMessages((prev) => prev.filter((m) => m.id !== messageId));

  // Plain, not the isLoading signal: a second tap in the same frame must see
  // the first. Set when a request goes out, cleared when its turn ends.
  let sending = false;
  // The send whose stream this chat is showing. A turn left behind (another
  // conversation opened, or a new chat) is no longer it: its callbacks are ignored.
  let liveTurn: Turn | null = null;
  // This chat's own: "Try again" and the same words typed again reuse the id
  // of a send that failed, so the server replays an edit instead of making it twice.
  const retryIds = createRetryIds();
  /** The retry key of each id `retryIds` gave. */
  const retryKeys = new Map<string, string>();
  /** Cards and notices already sent again as a search. */
  const searchedInstead = new Set<string>();
  let turnSeq = 0;

  // A toast's Undo can outlive this chat; the page it would tell is gone by then.
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  const onTrip = (trip: Trip) => {
    if (!disposed) opts.onTripEdited?.(trip);
  };

  const send = async (text: string, o: SendOptions = {}) => {
    if (sending) return;
    sending = true;
    const requestId = o.requestId ?? newRequestId();
    const tripId = o.tripId === null ? null : (o.tripId ?? opts.tripId?.() ?? null);

    if (o.userBubble) {
      appendMessage({
        id: `msg-${Date.now()}`,
        type: "user",
        content: text,
        timestamp: new Date(),
      });
    }

    // Push a streaming placeholder the stream patches live (text + results).
    const streamId = `msg-${Date.now()}-${++turnSeq}-response`;
    const t: Turn = {
      requestId,
      text,
      sawSearch: false,
      beforeId: streamId,
      intent: o.intent,
      tripId,
      key: retryKeys.get(requestId),
      sawComplete: false,
      tripCards: false,
      noticed: false,
      heard: false,
      answered: false,
      proposed: 0,
      reported: false,
      pickId: o.pickId,
    };
    liveTurn = t;
    setStreamingMessageId(streamId);
    appendMessage({
      id: streamId,
      type: "assistant",
      content: "",
      timestamp: new Date(),
      streaming: true,
    });

    if (o.userBubble) setCurrentMessage("");
    setIsLoading(true);
    setStreamProgress("Analyzing your request...");
    dispatchMuse({ kind: "send" });
    if (o.userBubble) offerStandingTask(text);

    try {
      const currentSessionId = sessionId();
      if (currentSessionId) {
        await continueExistingSession(currentSessionId, t);
      } else {
        await startNewSession(t);
      }
    } catch (error) {
      logger.error("Error sending message:", error);
      finishWithError(t, "Sorry, there was an error processing your request. Please try again.");
    }
  };

  const sendMessage = async () => {
    const text = currentMessage().trim();
    if (!text || sending) return;
    const key = retryKey(text, opts.tripId?.());
    const requestId = retryIds.idFor(key);
    retryKeys.set(requestId, key);
    await send(text, { requestId, userBubble: true });
  };

  const findMessage = (id: string) => messages().find((m) => m.id === id);
  const setPicked = (messageId: string, tripId: string | undefined) =>
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.tripPick
          ? { ...m, tripPick: { ...m.tripPick, pickedTripId: tripId } }
          : m,
      ),
    );

  /**
   * The card's message again as a search, with no trip and a new id. The
   * edit it answered stays applied. Once per card, however often it is tapped.
   * False when nothing was sent: a turn is still sending, or the card is spent.
   */
  const searchInstead = (messageId: string): boolean => {
    if (sending || searchedInstead.has(messageId)) return false;
    const text = findMessage(messageId)?.requestText;
    if (!text) return false;
    searchedInstead.add(messageId);
    patchMessage(messageId, { searchedInstead: true });
    void send(text, { intent: "search", tripId: null });
    return true;
  };

  /**
   * The pick card's message again, about the trip picked, with a new id.
   * False when nothing was sent: a turn is still sending, or a trip is picked.
   */
  const pickTrip = (messageId: string, tripId: string): boolean => {
    if (sending) return false;
    const m = findMessage(messageId);
    if (!m?.tripPick || m.tripPick.pickedTripId || !m.requestText) return false;
    setPicked(messageId, tripId);
    void send(m.requestText, { tripId, pickId: messageId });
    return true;
  };

  /** The notice goes, and exactly the request that failed is sent again: same id. */
  const retry = (messageId: string) => {
    if (sending) return;
    const m = findMessage(messageId);
    if (!m?.notice || !m.requestId || !m.requestText) return;
    setMessages((prev) => prev.filter((x) => x.id !== messageId));
    void send(m.requestText, {
      requestId: m.requestId,
      intent: m.requestIntent,
      tripId: m.requestTripId ?? null,
      // A pick that dropped: an ordinary error now re-opens the pick card.
      pickId: m.requestPickId,
    });
  };

  /**
   * "Tell me when…", "every morning…": ask the server what standing task it
   * would make of the message and offer it as a card after the answer. Stores
   * nothing. The message still goes to the chat as usual, and a failed
   * proposal just means no card — the user never asked for one outright.
   */
  const offerStandingTask = (text: string) => {
    if (!looksLikeWatchRequest(text)) return;
    watchApi
      .propose(text, browserTimeZone())
      .then((proposal) =>
        appendMessage({
          id: `watch-proposal-${Date.now()}`,
          type: "watch-proposal",
          content: proposal.title,
          timestamp: new Date(),
          watchProposal: proposal,
        }),
      )
      .catch((error) => logger.warn("No standing-task proposal:", error));
  };

  /** The thread a confirmed watch posts into; the stream mints it on start. */
  const watchSessionId = (): string | undefined =>
    sessionId() || streamingSession()?.sessionId || undefined;

  /** CreateWatch succeeded: the card gives way to the agent's confirmation. */
  const confirmStandingTask = (proposalMessageId: string, confirmation?: ConversationMessage) => {
    setMessages((prev) => {
      const rest = prev.filter((m) => m.id !== proposalMessageId);
      return confirmation ? [...rest, toChatMessage(confirmation)] : rest;
    });
    void invalidateWatches(queryClient);
  };

  /** "Not now": drop the card, no call. */
  const dismissStandingTask = (proposalMessageId: string) =>
    setMessages((prev) => prev.filter((m) => m.id !== proposalMessageId));

  /** The turn failed. One that got a notice shows only the notice. */
  const finishWithError = (t: Turn, content: string) => {
    if (t !== liveTurn) return;
    liveTurn = null;
    sending = false;
    dispatchMuse({ kind: "error" });
    setIsLoading(false);
    setStreamProgress("");
    setStreamingMessageId(null);
    if (t.noticed) {
      setMessages((prev) => prev.filter((m) => m.id !== t.beforeId));
      return;
    }
    patchMessage(t.beforeId, {
      type: "error",
      content,
      streaming: false,
      streamingData: undefined,
    });
    // The trip picked may be gone: the pick card's rows open again.
    if (t.pickId) setPicked(t.pickId, undefined);
  };

  const persistLocalSession = (completed: any) => {
    try {
      const localSessions = JSON.parse(localStorage.getItem("localChatSessions") || "[]");
      const data = completed.data || {};
      const summary = {
        id: completed.sessionId,
        title:
          data.itinerary_response?.itinerary_name ||
          `Trip to ${completed.city}` ||
          "New Conversation",
        preview: `Created an itinerary for ${completed.city || "your destination"}`,
        timestamp: new Date().toISOString(),
        messageCount: 2,
        hasItinerary: !!(data.points_of_interest || data.itinerary_response),
        cityName: completed.city,
        isLocal: true,
      };
      localSessions.unshift(summary);
      if (localSessions.length > MAX_LOCAL_SESSIONS) localSessions.splice(MAX_LOCAL_SESSIONS);
      localStorage.setItem("localChatSessions", JSON.stringify(localSessions));
      void queryClient.invalidateQueries({
        queryKey: ["chatSessions", activeProfileId()],
      });
      setLocalSessionsVersion((v) => v + 1);
    } catch (error) {
      logger.error("Failed to save session locally:", error);
    }
  };

  const startNewSession = async (t: Turn) => {
    const domain = detectDomain(t.text);
    const session = createStreamingSession(domain);
    session.query = t.text;
    setStreamingSession(session);
    keepStreaming("currentStreamingSession", session);

    const profile = activeProfileId();
    if (!profile) throw new Error("No search profile found");

    activeRequestId = t.requestId;
    streamingService.startStream(
      {
        message: t.text,
        requestId: t.requestId,
        profileId: profile,
        userLocation: requestLocation(),
        tripId: t.tripId ?? undefined,
        rendersHotelComparison: true,
        rendersTripEdit: true,
        intent: t.intent,
      },
      {
        session,
        hostPath: chatHostPath(),
        onEvent: (event) => onStreamEvent(event, t),
        onProgress: (updated) => {
          if (t !== liveTurn) return;
          setStreamingSession({ ...updated });
          setStreamProgress(progressLabel(updated));
          // Live: surface partial results in the streaming message as they arrive.
          patchMessage(t.beforeId, { streamingData: updated.data });
          keepStreaming("currentStreamingSession", updated);
        },
        onComplete: (completed) => finalizeStream(completed, t),
        onError: (error) => {
          if (t !== liveTurn) return;
          if (t.answered) return finalizeStream(session, t);
          if (!t.noticed) logger.error("Streaming error:", error);
          finishWithError(
            t,
            startErrorMessage(error, `Sorry, there was an error processing your request: ${error}`),
          );
        },
      },
    );
  };

  const continueExistingSession = async (existingSessionId: string, t: Turn) => {
    setStreamProgress("Continuing conversation...");
    const domain = detectDomain(t.text);
    const profile = activeProfileId();
    if (!profile) throw new Error("No search profile found");

    const currentCity =
      streamingSession()?.city || streamingSession()?.data?.general_city_data?.city || "";

    const session = createStreamingSession(domain);
    session.query = t.text;
    session.sessionId = existingSessionId;
    session.city = currentCity;
    setStreamingSession(session);

    // Real continuation: reuse the same stream keyed by sessionId. The server
    // resumes the existing session instead of minting a new one. An expired
    // session surfaces as an error event (onError), which clears sessionId so the
    // next send starts fresh.
    activeRequestId = t.requestId;
    streamingService.startStream(
      {
        message: t.text,
        requestId: t.requestId,
        profileId: profile,
        sessionId: existingSessionId,
        cityName: currentCity,
        userLocation: requestLocation(),
        tripId: t.tripId ?? undefined,
        rendersHotelComparison: true,
        rendersTripEdit: true,
        intent: t.intent,
      },
      {
        session,
        hostPath: chatHostPath(),
        onEvent: (event) => onStreamEvent(event, t),
        onProgress: (updated) => {
          if (t !== liveTurn) return;
          setStreamingSession({ ...updated });
          setStreamProgress(
            "general_city_data" in updated.data && updated.data.general_city_data
              ? `Processing updates for ${updated.data.general_city_data.city}...`
              : "Processing your follow-up request...",
          );
          patchMessage(t.beforeId, { streamingData: updated.data });
          keepStreaming("currentStreamingSession", updated);
        },
        onComplete: (completed) => finalizeStream(completed, t),
        onError: (error) => {
          if (t !== liveTurn) return;
          if (t.answered) return finalizeStream(session, t);
          if (!t.noticed) logger.error("ContinueChat streaming error:", error);
          if (error.includes("not found") || error.includes("expired")) setSessionId(null);
          finishWithError(
            t,
            startErrorMessage(
              error,
              `Sorry, there was an error: ${error}. Try sending your message again.`,
            ),
          );
        },
      },
    );
  };

  /** Finalize the streaming placeholder into a completed assistant message. */
  const finalizeStream = (completed: any, t: Turn) => {
    if (t !== liveTurn) return;
    liveTurn = null;
    // Also covers a stopped stream or one that ended without a complete frame.
    sending = false;
    dispatchMuse({ kind: "complete" });
    setStreamingSession(completed);
    setIsLoading(false);
    setStreamProgress("");
    setStreamingMessageId(null);
    const streamId = t.beforeId;
    // A trip turn's answer is its edit or pick card. It saves no session of
    // its own: no local entry, no completed streaming session.
    if (t.tripCards && t.proposed === 0) {
      if (completed.sessionId) setSessionId(completed.sessionId);
      setMessages((prev) => prev.filter((m) => m.id !== streamId));
      return;
    }
    // Only `complete`: the server had already done what was asked.
    if (
      t.sawComplete &&
      !t.sawSearch &&
      !t.tripCards &&
      !t.reported &&
      !t.noticed &&
      t.proposed === 0 &&
      !responseHasContent(completed.data)
    ) {
      if (completed.sessionId) setSessionId(completed.sessionId);
      patchMessage(streamId, {
        content: HANDLED_MESSAGE,
        hasItinerary: false,
        showResults: false,
        streaming: false,
      });
      return;
    }
    // A hotel comparison is already in the thread as its own card. The turn
    // has no results to list, so it gets no "here's your itinerary" line and
    // no empty results block; its placeholder simply goes. The session is
    // kept, so a follow-up continues the same conversation.
    if (t.reported && t.proposed === 0) {
      if (completed.sessionId) setSessionId(completed.sessionId);
      setMessages((prev) => prev.filter((m) => m.id !== streamId));
      const pid = activeProfileId();
      if (pid) void queryClient.invalidateQueries({ queryKey: ["chatSessions", pid] });
      return;
    }
    // A turn that proposed changes and brought no result has cards, not
    // results: no local "itinerary" session entry (it has no city), but the
    // server's session list still refreshes. After an edit card, this line
    // sits between it and the proposals. A search that also proposed (a
    // follow-up's replace_plan) ends as a search below; its cards follow.
    if (t.proposed > 0 && !responseHasContent(completed.data)) {
      if (completed.sessionId) setSessionId(completed.sessionId);
      patchMessage(streamId, {
        content: "Here's what I can change on your trip — confirm the ones you want.",
        hasItinerary: false,
        showResults: false,
        streaming: false,
      });
      const pid = activeProfileId();
      if (pid) void queryClient.invalidateQueries({ queryKey: ["chatSessions", pid] });
      return;
    }
    if (completed.sessionId) {
      setSessionId(completed.sessionId);
      if (!opts.embedded) persistLocalSession(completed);
    }
    patchMessage(streamId, {
      content: getCompletionMessage(completed.domain, completed.city),
      hasItinerary: true,
      streamingData: completed.data,
      showResults: true,
      streaming: false,
    });
    keepStreaming("completedStreamingSession", completed);
    const pid = activeProfileId();
    if (pid) void queryClient.invalidateQueries({ queryKey: ["chatSessions", pid] });
  };

  /**
   * Stop this chat's stream — finalizes the partial answer, no error. Other
   * searches running in the background keep going. Before the server's
   * `start` there is no session id yet, so the request id names the run.
   */
  const stopStreaming = () => {
    if (!isLoading()) return;
    streamingService.stop(streamingSession()?.sessionId || activeRequestId || undefined);
  };

  /**
   * Another conversation takes the thread: the running send, if any, is
   * stopped, and nothing it still sends reaches this chat. The composer and
   * Stop are free for the next message.
   */
  const leaveTurn = () => {
    const t = liveTurn;
    if (!t) return;
    liveTurn = null;
    sending = false;
    activeRequestId = "";
    setIsLoading(false);
    setStreamProgress("");
    setStreamingMessageId(null);
    setStreamingSession(null);
    dispatchMuse({ kind: "settle" });
    // By request id: no id would stop every run, the background ones too.
    streamingService.stop(t.requestId);
  };

  const newChat = () => {
    leaveTurn();
    setMessages([
      {
        id: "welcome-new",
        type: "assistant",
        content: `Hello! I'm ready to help you plan your next adventure. What would you like to explore today?`,
        timestamp: new Date(),
        hasItinerary: false,
      },
    ]);
    setSessionId(null);
    setSelectedSession(null);
    setStreamingSession(null);
    setStreamProgress("");
    setStreamingMessageId(null);
    setExpandedResults(new Set<string>());
    sessionStorage.removeItem("currentStreamingSession");
    sessionStorage.removeItem("completedStreamingSession");
    sessionStorage.removeItem("lastKnownSessionId");
    sessionStorage.removeItem("fallbackSessionId");
  };

  /**
   * Load a past conversation. History comes from the cached getChatSessions
   * result (the Connect RPC already returns conversationHistory) — the old REST
   * details endpoint was removed.
   */
  const loadSession = (session: any) => {
    leaveTurn();
    setSelectedSession(session);
    setCurrentMessage("");
    setExpandedResults(new Set<string>());
    sessionStorage.removeItem("currentStreamingSession");
    sessionStorage.removeItem("completedStreamingSession");
    setIsLoading(true);
    setStreamProgress("Loading conversation history...");

    try {
      const full = sessions().find((s: any) => s.id === session.id) || session;
      const history = full.conversationHistory || full.conversation_history || [];

      let conversationMessages: ChatMessage[];
      if (history.length > 0) {
        // A turn answered by a card (a hotel comparison with no verdict) is
        // stored with no text and no data. The card is not kept by the
        // session, so there is nothing to draw for it: leave it out rather
        // than show an empty bubble.
        const drawable = history.filter(
          (msg: any) =>
            msg.role === "user" ||
            String(msg.content || msg.message || "").trim() !== "" ||
            !!(msg.data || msg.streaming_data),
        );
        conversationMessages = drawable.map((msg: any, index: number) => ({
          id: `session-${session.id}-msg-${index}`,
          type: msg.role === "user" ? "user" : "assistant",
          // The server stores the user turn wrapped in the prompt it built
          // ("Unified Chat Stream - Domain: …, Message: …"); show the message
          // the user actually typed.
          content:
            (msg.role === "user"
              ? stripPromptWrapper(msg.content || msg.message || "")
              : msg.content || msg.message) || "No content available",
          timestamp: new Date(msg.timestamp || msg.created_at || full.timestamp),
          hasItinerary: msg.role === "assistant" && !!(msg.data || msg.streaming_data),
          streamingData: msg.data || msg.streaming_data || null,
          showResults: msg.role === "assistant" && !!(msg.data || msg.streaming_data),
          origin: msg.origin,
          sourceLabel: msg.sourceLabel,
        }));
      } else {
        conversationMessages = [
          {
            id: `session-${session.id}-placeholder-user`,
            type: "user",
            content: session.preview || "Previous conversation",
            timestamp: new Date(session.timestamp),
          },
          {
            id: `session-${session.id}-placeholder-assistant`,
            type: "assistant",
            content: `I helped you with ${(session.title || "your trip").toLowerCase()}${session.cityName ? ` in ${session.cityName}` : ""}.`,
            timestamp: new Date(session.timestamp),
            hasItinerary: session.hasItinerary || false,
          },
        ];
      }

      setSessionId(session.id);

      const lastWithData = [...history]
        .reverse()
        .find((msg: any) => msg.role === "assistant" && msg.data);
      if (lastWithData?.data) {
        const restored = {
          sessionId: session.id,
          domain: lastWithData.data.domain || "general",
          city: session.cityName || lastWithData.data.general_city_data?.city,
          query: "",
          data: lastWithData.data,
        };
        setStreamingSession(restored);
        sessionStorage.setItem("completedStreamingSession", JSON.stringify(restored));
      }

      setMessages([
        ...conversationMessages,
        {
          id: "session-loaded",
          type: "assistant",
          content: `Welcome back! I've loaded our previous conversation${session.cityName ? ` about your trip to ${session.cityName}` : ""} with ${conversationMessages.length} messages. How can I help you continue planning?`,
          timestamp: new Date(),
          hasItinerary: false,
        },
      ]);
    } catch (error) {
      logger.error("Error loading session:", error);
      setMessages([
        {
          id: "session-error",
          type: "assistant",
          content: session.cityName
            ? `I found your previous conversation about ${session.cityName}, but couldn't load the full history. Let's continue from here!`
            : `I found your previous conversation, but couldn't load the full history. Let's continue from here!`,
          timestamp: new Date(),
          hasItinerary: session.hasItinerary || false,
        },
      ]);
      setSessionId(session.id);
    } finally {
      setIsLoading(false);
      setStreamProgress("");
    }
  };

  const toggleResultExpansion = (messageId: string) => {
    setExpandedResults((prev) => {
      const next = new Set<string>(prev);
      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);
      return next;
    });
  };

  /** Bookmark the itinerary attached to a message. */
  const saveMessage = async (message: ChatMessage) => {
    const city = message.streamingData?.general_city_data;
    if (!city?.city) return;
    try {
      await saveItineraryMutation.mutate({
        session_id: sessionId() || message.streamingData?.session_id,
        primary_city_name: city.city,
        title: `${city.city} Itinerary`,
        description: city.description || `Itinerary for ${city.city}`,
        tags: [],
        is_public: false,
      });
    } catch (error) {
      logger.error("Failed to bookmark itinerary:", error);
    }
  };

  /** Share the current conversation via the Web Share API. */
  const shareMessage = (message: ChatMessage) => {
    const city = message.streamingData?.general_city_data?.city;
    const title = city ? `Itinerary for ${city}` : "My Loci itinerary";
    if (navigator.share) {
      navigator.share({ title, text: title, url: window.location.href }).catch(() => {});
    } else {
      navigator.clipboard?.writeText(window.location.href).catch(() => {});
    }
  };

  return {
    // state
    messages,
    currentMessage,
    setCurrentMessage,
    isLoading,
    sessionId,
    showProfileSelector,
    setShowProfileSelector,
    selectedSession,
    streamingSession,
    streamProgress,
    expandedResults,
    streamingMessageId,
    /** Muse header avatar phase + status line. */
    muse,
    /** Composer focus/blur feed the "is listening" state. */
    setComposerFocused: (focused: boolean) => dispatchMuse({ kind: focused ? "focus" : "blur" }),
    // profiles
    profiles,
    activeProfileName,
    selectProfileByName,
    // derived
    sessions,
    chatSessionsQuery,
    // actions
    sendMessage,
    stopStreaming,
    newChat,
    loadSession,
    toggleResultExpansion,
    saveMessage,
    shareMessage,
    // AI trip edits
    searchInstead,
    pickTrip,
    retry,
    // standing tasks
    watchSessionId,
    confirmStandingTask,
    dismissStandingTask,
    applyTripAction,
    dismissTripAction,
    settleHotelReport,
  };
}
