// Streaming service for the unified chat API.
//
// This consumes the ONE canonical stream reader (streamChatEvents) — which reads
// the typed proto oneof directly — and projects normalized events onto a
// StreamingSession, preserving the manager callback contract that useChat relies
// on (onProgress / onComplete / onError / onRedirect).
//
// The previous implementation hand-rolled an SSE text parser plus a
// brace-counting JSON accumulator (chunkBuffer) because structured data used to
// arrive as buffered LLM text chunks. Structured data now arrives as typed
// events, so all of that machinery is gone.

import type {
  StreamingSession,
  DomainType,
  UnifiedChatResponse,
  AiCityResponse,
} from "./api/types";
import type { ChatStreamParams, LociStreamEvent } from "./streaming/chatStream";
import {
  applyCityEvent,
  applyStopEvent,
  finishStops,
  stopsFromRoute,
} from "./streaming/multi-city";
import { startsSearch, streamWithReconnect } from "./streaming/reconnect";
import {
  clearActiveSession,
  persistActiveSession,
  removeRun,
  upsertRun,
  type LiveStream,
  type RunPatch,
} from "./streaming/live-stream-store";
import { COMPLETED_SESSION_KEY } from "./streaming/restore-session";
import { responseHasContent } from "./streaming/response-content";
import { saveCompletedSession } from "./streaming/completed-sessions";
import { hydrateFinishedSession } from "./streaming/hydrate-session";
import { logger } from "./logger";

export interface StreamingSessionManager {
  session: StreamingSession;
  /**
   * The server has minted a session id (and told us the domain it detected).
   * Fired once. This is the moment to navigate: everything a results route
   * needs to bind to the live stream is known, and the stream keeps running
   * after the caller unmounts.
   */
  onStart?: (session: StreamingSession) => void;
  onProgress: (session: StreamingSession) => void;
  onComplete: (session: StreamingSession) => void;
  onError: (error: string) => void;
  onRedirect?: (domain: DomainType, data: UnifiedChatResponse) => void;
  /**
   * The page that renders this run inline while it streams, when that is not
   * its result page (/chat). RunWatcher treats it as the run's own page.
   */
  hostPath?: string;
  /** Every normalized stream event, before it is projected onto the session. */
  onEvent?: (event: LociStreamEvent) => void;
}

/** One in-flight stream: its manager and the controller that can stop it. */
interface Run {
  manager: StreamingSessionManager;
  controller: AbortController;
  requestId: string;
  /** Empty until the server's `start` names it (or a resume supplies it). */
  sessionId: string;
  profileId?: string;
  query: string;
  aborted: boolean;
  started: boolean;
  /**
   * This turn edited or asked about a trip rather than searching: no search
   * event reached it. It leaves no completed session behind.
   */
  tripTurn: boolean;
  /** An event other than a trip event or the end has reached this run (startsSearch). */
  sawSearch: boolean;
  /** The request asked for trip edits: a turn of it that never searched saves nothing. */
  tripEditCapable: boolean;
  // The store entry's resume token and creation time, kept here as well: the
  // store's writes are staged, so reading them back from it within the event
  // that wrote them returns the previous event's values.
  lastEventId: string;
  startedAt: number;
}

export const newRequestId = (): string => {
  const c = (globalThis as any).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export { responseHasContent };

export class StreamingChatService {
  // Every stream in flight, keyed by request id: a fresh search has no
  // session id until the server's `start` event mints one.
  private runs = new Map<string, Run>();

  /**
   * Open a chat stream for the given request and drive the manager callbacks.
   * Other runs keep going: each has its own manager, controller and store
   * entry, so a second search no longer stops the first.
   */
  public startStream(params: ChatStreamParams, manager: StreamingSessionManager): void {
    const run: Run = {
      manager,
      controller: new AbortController(),
      requestId: params.requestId ?? newRequestId(),
      sessionId: params.sessionId ?? "",
      profileId: params.profileId,
      query: params.message,
      aborted: false,
      started: false,
      tripTurn: false,
      // A resume token exists only for a search run, and its replay may
      // begin after every search event (a hotel comparison's tail).
      sawSearch: Boolean(params.resumeToken),
      tripEditCapable: Boolean(params.rendersTripEdit),
      lastEventId: params.resumeToken ?? "",
      startedAt: Date.now(),
    };
    this.runs.set(run.requestId, run);

    // A fresh search has no key yet; it is listed on `start`. A resume knows
    // its session id, so the page can bind before the server replays.
    if (run.sessionId) {
      upsertRun(run.sessionId, {
        requestId: run.requestId,
        domain: manager.session.domain,
        city: manager.session.city ?? "",
        query: params.message,
        phase: "connecting",
        // A resume hands back what the envelope saved, so the page has
        // something to show while the server replays.
        data: responseHasContent(manager.session.data) ? manager.session.data : null,
        error: null,
        lastEventId: run.lastEventId,
        tokenCount: 0,
        startedAt: run.startedAt,
        source: "service",
        url: getDomainRoute(manager.session.domain, run.sessionId, manager.session.city),
        ...(manager.hostPath ? { hostPath: manager.hostPath } : {}),
      });
    }

    void this.consume({ ...params, requestId: run.requestId }, run);
  }

  /** Stop one run (by session id, or by request id before the server has
   *  named it), or every run. Hands the partial session to onComplete, does
   *  not surface an error, and unlists the run: a stopped search did not
   *  finish, so nothing announces it or saves it as a result. */
  public stop(id?: string): void {
    for (const run of this.runs.values()) {
      if (id && run.sessionId !== id && run.requestId !== id) continue;
      run.aborted = true;
      run.controller.abort();
    }
  }

  /**
   * Whether a run for this session is being read right now. Answered from the
   * service's own bookkeeping, so it is true from the moment startStream
   * returns, before the live store has flushed the run's entry.
   */
  public isRunning(sessionId: string): boolean {
    if (!sessionId) return false;
    for (const run of this.runs.values()) {
      const s = run.manager.session;
      // Stopped, finished and failed runs linger here until their reader
      // returns; none of them is a stream a page could bind to.
      if (run.sessionId === sessionId && !run.aborted && !s.isComplete && !s.error) return true;
    }
    return false;
  }

  /** Patch this run's store entry, once it has a session id to key it by. */
  private live(run: Run, patch: RunPatch): void {
    if (run.sessionId) upsertRun(run.sessionId, patch);
  }

  private async consume(params: ChatStreamParams, run: Run): Promise<void> {
    try {
      // A dropped connection resumes this same run (same manager, same store
      // entry) instead of failing it: see reconnect.ts.
      for await (const event of streamWithReconnect(params, run.controller.signal)) {
        if (run.aborted) break;
        await this.project(event, run);
      }
      this.handleStreamComplete(run);
    } catch (error) {
      if (run.aborted) {
        this.handleStreamComplete(run);
        return;
      }
      logger.error("Stream processing error:", error);
      run.manager.onError(`Stream error: ${String(error)}`);
      this.live(run, { phase: "error", error: String(error) });
      if (run.sessionId) clearActiveSession(run.sessionId);
    } finally {
      // A retry that reuses this request id may already be listed under it.
      if (this.runs.get(run.requestId) === run) this.runs.delete(run.requestId);
    }
  }

  /** Mirror the session into this run's store entry and resume envelope. */
  private publish(run: Run, extra: Partial<LiveStream> = {}): void {
    const s = run.manager.session;
    this.live(run, {
      domain: s.domain,
      city: s.city ?? "",
      data: s.data ?? null,
      ...(s.route ? { route: s.route, stops: s.stops } : {}),
      ...extra,
    });
    // A finished run has nothing to resume. Writing its envelope here, after
    // live() has already let RunWatcher announce and clear it, left it on
    // disk, and the next reload announced the same run again.
    const finished = extra.phase === "complete" || extra.phase === "error";
    if (run.sessionId && !finished) {
      persistActiveSession({
        sessionId: run.sessionId,
        requestId: run.requestId,
        profileId: run.profileId,
        lastEventId: run.lastEventId,
        query: run.query,
        domain: s.domain,
        city: s.city ?? "",
        startedAt: run.startedAt,
        data: s.data ?? null,
        ...(s.route ? { route: s.route, stops: s.stops } : {}),
      });
    }
  }

  // Project a normalized event onto the session and fire callbacks.
  private project(event: LociStreamEvent, run: Run): void | Promise<void> {
    const mgr = run.manager;
    const isCity = mgr.session.domain === "general" || mgr.session.domain === "itinerary";
    // `start` names the run; key it first so its own event id is recorded.
    if (event.kind === "start" && event.sessionId) {
      // A newly named run's entry is created now; a resume keeps its own time.
      if (run.sessionId !== event.sessionId) run.startedAt = Date.now();
      run.sessionId = event.sessionId;
    }
    if (event.eventId) {
      run.lastEventId = event.eventId;
      this.live(run, { lastEventId: event.eventId });
    }
    mgr.onEvent?.(event);

    // A continued session may send no `start`, so a trip turn is known by what
    // arrives: a trip event, or a proposal before any search event.
    if (startsSearch(event)) run.sawSearch = true;
    else if (
      event.kind === "trip_edit" ||
      event.kind === "trip_pick" ||
      (event.kind === "action_proposal" && !run.sawSearch)
    )
      run.tripTurn = true;

    if (event.kind === "route") {
      mgr.session.route = event.route;
      mgr.session.stops = stopsFromRoute(event.route, mgr.session.stops);
      if (event.route.tripId) mgr.session.tripId = event.route.tripId;
      this.publish(run);
      mgr.onProgress(mgr.session);
      return;
    }
    if (event.stopIndex !== undefined && mgr.session.stops) {
      // A city of a multi-city trip. Its error is that city's, not the run's.
      mgr.session.stops = applyStopEvent(mgr.session.stops, event, isCity);
      // The first city stands in for `data` so every existing reader of
      // session.data keeps rendering something.
      const first = mgr.session.stops[0]?.data;
      if (first) mgr.session.data = first;
      this.publish(run);
      mgr.onProgress(mgr.session);
      return;
    }

    switch (event.kind) {
      case "start":
        if (event.sessionId) mgr.session.sessionId = event.sessionId;
        if (event.domain) mgr.session.domain = event.domain as DomainType;
        if (event.city) mgr.session.city = event.city;
        if (mgr.session.sessionId) run.sessionId = mgr.session.sessionId;
        this.publish(run, {
          phase: "streaming",
          url: getDomainRoute(mgr.session.domain, run.sessionId, mgr.session.city),
          source: "service",
          requestId: run.requestId,
          query: run.query,
          ...(mgr.hostPath ? { hostPath: mgr.hostPath } : {}),
          // A resume keeps the time its entry was created with.
          startedAt: run.startedAt,
        });
        if (!run.started) {
          run.started = true;
          mgr.onStart?.(mgr.session);
        }
        mgr.onProgress(mgr.session);
        break;

      case "token":
      case "partial":
        // Incremental text is never rendered: three workers stream JSON
        // fragments into one channel with no part label. It only proves the
        // server is still writing.
        // Counted inside the write: two tokens in one frame must count two.
        this.live(run, (entry) => ({ tokenCount: entry.tokenCount + 1 }));
        mgr.onProgress(mgr.session);
        break;

      case "city_data":
        mgr.session.data =
          applyCityEvent(mgr.session.data, event, isCity, mgr.session.sessionId) ??
          mgr.session.data;
        if (event.city?.city) mgr.session.city = event.city.city;
        this.publish(run);
        mgr.onProgress(mgr.session);
        break;

      case "general_pois":
        mgr.session.data =
          applyCityEvent(mgr.session.data, event, isCity, mgr.session.sessionId) ??
          mgr.session.data;
        this.publish(run);
        mgr.onProgress(mgr.session);
        break;

      case "itinerary":
        // The itinerary event carries the full aggregate city response.
        mgr.session.data =
          applyCityEvent(mgr.session.data, event, isCity, mgr.session.sessionId) ??
          mgr.session.data;
        if (event.cityResponse.general_city_data?.city) {
          mgr.session.city = event.cityResponse.general_city_data.city;
        }
        this.publish(run);
        mgr.onProgress(mgr.session);
        break;

      case "hotels":
      case "restaurants":
      case "activities":
        if (event.city?.city) mgr.session.city = event.city.city;
        mgr.session.data =
          applyCityEvent(mgr.session.data, event, isCity, mgr.session.sessionId) ??
          mgr.session.data;
        this.publish(run);
        mgr.onProgress(mgr.session);
        break;

      case "gastronomy":
        // Rides on an itinerary/general answer, or is the whole answer of a
        // gastronomy search. It lands before the itinerary event, which
        // carries it again on the full response.
        mgr.session.data =
          applyCityEvent(mgr.session.data, event, isCity, mgr.session.sessionId) ??
          mgr.session.data;
        this.publish(run);
        mgr.onProgress(mgr.session);
        break;

      case "accessible_route":
        mgr.session.data =
          applyCityEvent(mgr.session.data, event, isCity, mgr.session.sessionId) ??
          mgr.session.data;
        this.publish(run);
        mgr.onProgress(mgr.session);
        break;

      case "progress":
        mgr.onProgress(mgr.session);
        break;

      case "hotel_comparison":
        // The report is the turn's whole answer and belongs to the thread,
        // not to a results page: it reached the caller through onEvent above.
        // The session only notes that there was one, so a caller that sees
        // just the finished run can tell it had an answer. Not the report
        // itself: sessions are written to sessionStorage as JSON, and a proto
        // message carries bigints.
        mgr.session.hasHotelReport = true;
        mgr.onProgress(mgr.session);
        break;

      case "trip_edit":
      case "trip_pick":
        // The payload reached the caller through onEvent above; the session
        // carries none of it (a proto payload holds bigints).
        mgr.onProgress(mgr.session);
        break;

      case "error":
        mgr.session.error = event.userMessage;
        this.live(run, { phase: "error", error: event.userMessage });
        if (run.sessionId) clearActiveSession(run.sessionId);
        mgr.onError(event.userMessage);
        break;

      case "complete":
        if (mgr.session.stops) mgr.session.stops = finishStops(mgr.session.stops);
        return this.handleComplete(event, run);
    }
  }

  private async handleComplete(
    event: Extract<LociStreamEvent, { kind: "complete" }>,
    run: Run,
  ): Promise<void> {
    const mgr = run.manager;
    if (mgr.session.isComplete) return; // guard double-complete

    // Prefer the aggregate on the complete event only when it has content.
    if (event.result && responseHasContent(event.result)) {
      // The aggregate does not carry the walking legs; they came on their
      // own events and would be lost with the object they sat on.
      const routes = (mgr.session.data as Partial<AiCityResponse> | null)?.accessible_routes;
      mgr.session.data =
        routes && !event.result.accessible_routes
          ? { ...event.result, accessible_routes: routes }
          : event.result;
      if (event.result.general_city_data?.city) {
        mgr.session.city = event.result.general_city_data.city;
      }
    }
    if (event.sessionId) mgr.session.sessionId = event.sessionId;
    if (!run.sessionId && mgr.session.sessionId) run.sessionId = mgr.session.sessionId;
    if (event.tripId) mgr.session.tripId = event.tripId;

    // The result was not on the stream (a resume after the server's buffer
    // was gone, or a run settled by GetRunStatus): load it before finishing,
    // so the store, onComplete and onRedirect all get the real result rather
    // than whatever arrived before the drop. Only when the server has nothing
    // does the run finish with no data, and pages fall through to their own
    // fetch.
    let offStream = Boolean(event.loadFromSession);
    if (offStream && mgr.session.sessionId) {
      const stored = await hydrateFinishedSession(mgr.session.sessionId, mgr.session.domain);
      if (run.aborted || mgr.session.isComplete) return;
      if (stored) {
        mgr.session.data = stored;
        const city = (stored as Partial<AiCityResponse>).general_city_data?.city;
        if (city) mgr.session.city = city;
        offStream = false;
      }
    }

    // A capable turn that never searched and brought no result was handled
    // without one (a replay ending in only `complete`): finalizing it would
    // save an empty result over the conversation's own.
    const handled =
      run.tripEditCapable && !run.sawSearch && !(event.result && responseHasContent(event.result));
    if (run.tripTurn || handled) {
      this.abandon(run);
      return;
    }
    this.finalize(run, { url: event.navigation?.url, loadFromSession: offStream });

    if (mgr.onRedirect && mgr.session.data) {
      mgr.onRedirect(mgr.session.domain, mgr.session.data as UnifiedChatResponse);
    }
  }

  private handleStreamComplete(run: Run): void {
    const s = run.manager.session;
    if (s.isComplete) return;
    if (run.aborted) {
      this.abandon(run);
      return;
    }
    // streamChatEvents reports a failure as a final `error` event and then
    // returns. That run failed; finalizing it here flipped it to complete
    // and saved its partial data as a result.
    if (s.error) return;
    // Stream ended without an explicit complete event — finalize anyway.
    if (run.tripTurn || (run.tripEditCapable && !run.sawSearch)) {
      this.abandon(run);
      return;
    }
    this.finalize(run);
  }

  /**
   * A stopped run. Its caller still gets the partial session (useChat's Stop
   * turns it into the answer shown in the chat), but the run is unlisted and
   * its envelope dropped: no `complete` phase, no toast, no completed-session
   * save that a later restore would read back as a finished result.
   */
  private abandon(run: Run): void {
    const s = run.manager.session;
    s.isComplete = true;
    if (run.sessionId) {
      removeRun(run.sessionId);
      clearActiveSession(run.sessionId);
    }
    run.manager.onComplete(s);
  }

  /**
   * The one place a finished session is recorded: the store flips to
   * `complete`, and the payload goes to sessionStorage for the reload path
   * (restore-session.ts reads it back). Callers used to each write this
   * themselves — three copies, two key shapes.
   */
  private finalize(run: Run, end: { url?: string; loadFromSession?: boolean } = {}): void {
    const s = run.manager.session;
    s.isComplete = true;
    // A run that never saw `start` has no url yet; notifications link to it.
    // The server's own url (a resume settled by GetRunStatus) wins.
    const url = end.url || (run.sessionId ? getDomainRoute(s.domain, run.sessionId, s.city) : "");
    this.publish(run, {
      phase: "complete",
      ...(url ? { url } : {}),
      // The result was not on the stream (a resume after the server's buffer
      // was gone): whatever arrived before the drop is partial. Listing no
      // data makes pages load the session from the server instead.
      ...(end.loadFromSession ? { data: null } : {}),
    });
    if (run.sessionId) clearActiveSession(run.sessionId);
    if (s.sessionId && !end.loadFromSession) {
      try {
        sessionStorage.setItem(COMPLETED_SESSION_KEY, JSON.stringify(s));
      } catch {
        /* private mode / quota */
      }
      saveCompletedSession(s.sessionId, s);
    }
    run.manager.onComplete(s);
  }

  // Clean up resources
  public cleanup(): void {
    this.stop();
    this.runs.clear();
  }
}

// Helper function to create a streaming session
export const createStreamingSession = (domain: DomainType = "general"): StreamingSession => {
  return {
    sessionId: "",
    domain,
    data: {},
    isComplete: false,
  };
};

// Helper function to get route path based on domain
export const getDomainRoute = (domain: DomainType, sessionId?: string, city?: string): string => {
  let baseRoute: string;

  switch (domain) {
    case "itinerary":
    case "general":
      baseRoute = "/itinerary";
      break;
    case "accommodation":
      baseRoute = "/hotels";
      break;
    case "dining":
      baseRoute = "/restaurants";
      break;
    case "activities":
      baseRoute = "/activities";
      break;
    case "gastronomy":
      baseRoute = "/gastronomy";
      break;
    default:
      baseRoute = "/itinerary";
      break;
  }

  // Add query parameters if provided
  const params = new URLSearchParams();
  if (sessionId) params.append("sessionId", sessionId);
  if (city) params.append("cityName", city);
  if (domain) params.append("domain", domain);

  const queryString = params.toString();
  return queryString ? `${baseRoute}?${queryString}` : baseRoute;
};

// Export singleton instance
export const streamingService = new StreamingChatService();
