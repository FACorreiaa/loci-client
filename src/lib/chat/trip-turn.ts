// A trip turn: the edited-trip and pick cards a turn draws, and the notice a
// turn that got no answer ends with.
//
// Two halves. The thread half is pure: useChat keeps the turn's flags and
// applies the edit; foldTripMessages only says what the thread becomes. The
// box half (createTripTurn) is the one turn a search box's panel shows under
// the box, on the dashboard and on /discover.
//
// Every card is keyed by the request id the client sent, so a replay of the
// same request (a reconnect, Try again) replaces its card instead of adding one.
import { createSignal } from "solid-js";
import type { QueryClient } from "@tanstack/solid-query";
import type { TripNoticeData } from "~/components/chat/TripNotice";
import type { ChatMessage } from "~/lib/hooks/useChat";
import {
  EDIT_IN_FLIGHT,
  type ActionProposal,
  type ChatStreamParams,
  type LociStreamEvent,
  type TripCandidate,
} from "~/lib/streaming/chatStream";
import { isTripTurnEvent, startsSearch } from "~/lib/streaming/reconnect";
import { applyTripEdit } from "~/lib/trips/apply-trip-edit";
import { toTripEditView, type TripEditView } from "~/lib/trips/trip-edit";

/** What a turn with only `complete` (no card, no results) says. */
export const HANDLED_MESSAGE = "That's already been handled.";

export const tripEditMessageId = (requestId: string) => `trip-edit-${requestId}`;
export const tripPickMessageId = (requestId: string) => `trip-pick-${requestId}`;
export const tripNoticeMessageId = (requestId: string) => `trip-notice-${requestId}`;

/** One send in the thread, as it was sent: what Search instead, a pick and Try again re-send. */
export interface ThreadTurn {
  requestId: string;
  text: string;
  /** A search has started on this turn (see `startsSearch`). */
  sawSearch: boolean;
  /** The turn's streaming placeholder: its cards go just before it. */
  beforeId?: string;
  intent?: "search";
  /** The trip sent, or null for none. */
  tripId?: string | null;
}

/**
 * Whether this event means the turn is a search. A handled trip turn sends
 * only trip events and then `complete`; anything else (a continued session's
 * search opens with `progress`, not `start`) is a search under way. The same
 * rule reconnect.ts resumes by, and the stream service saves by.
 */
export { startsSearch };

/** The notice an error ends a turn with, or undefined for an ordinary error. */
export function noticeFor(ev: LociStreamEvent, sawSearch: boolean): TripNoticeData | undefined {
  if (ev.kind !== "error") return undefined;
  if (ev.quotaReason === "edit_daily_limit") return { kind: "edit_limit", message: ev.userMessage };
  if (ev.internalCode === EDIT_IN_FLIGHT) return { kind: "in_flight", message: ev.userMessage };
  // A search that dropped is resumed or reported as before: Try again would
  // send (and charge) it again.
  if (ev.transport && !sawSearch) return { kind: "dropped", message: "" };
  return undefined;
}

const requestOf = (turn: ThreadTurn) => ({
  requestId: turn.requestId,
  requestText: turn.text,
  requestIntent: turn.intent,
  requestTripId: turn.tripId,
});

/**
 * The card goes before the turn's placeholder; one already there (a replay)
 * is replaced in place and keeps "Searched instead".
 */
function placeCard(messages: ChatMessage[], card: ChatMessage, beforeId?: string): ChatMessage[] {
  const at = messages.findIndex((m) => m.id === card.id);
  if (at >= 0) {
    const prev = messages[at];
    const next = messages.slice();
    next[at] = { ...card, searchedInstead: prev.searchedInstead };
    return next;
  }
  const before = beforeId ? messages.findIndex((m) => m.id === beforeId) : -1;
  if (before < 0) return [...messages, card];
  return [...messages.slice(0, before), card, ...messages.slice(before)];
}

/** The thread with this event's card or notice in it; the same array when it has none. */
export function foldTripMessages(
  messages: ChatMessage[],
  ev: LociStreamEvent,
  turn: ThreadTurn,
  now: Date = new Date(),
): ChatMessage[] {
  if (ev.kind === "trip_edit") {
    const view = toTripEditView(ev.edit, ev.message, turn.requestId);
    return placeCard(
      messages,
      {
        id: tripEditMessageId(turn.requestId),
        type: "trip-edit",
        content: view.summary,
        timestamp: now,
        tripEdit: view,
        ...requestOf(turn),
      },
      turn.beforeId,
    );
  }
  if (ev.kind === "trip_pick") {
    const id = tripPickMessageId(turn.requestId);
    const picked = messages.find((m) => m.id === id)?.tripPick?.pickedTripId;
    return placeCard(
      messages,
      {
        id,
        type: "trip-pick",
        content: ev.message,
        timestamp: now,
        tripPick: { title: ev.message, candidates: ev.candidates, pickedTripId: picked },
        ...requestOf(turn),
      },
      turn.beforeId,
    );
  }
  const notice = noticeFor(ev, turn.sawSearch);
  if (!notice) return messages;
  const id = tripNoticeMessageId(turn.requestId);
  return [
    ...messages.filter((m) => m.id !== id),
    { id, type: "notice", content: notice.message, timestamp: now, notice, ...requestOf(turn) },
  ];
}

// ---------------------------------------------------------------------------
// The box half: one turn under a search box.

/** What a search box's panel shows for its last message. Carries bigints: never stored. */
export interface TripTurn {
  /** The request this turn was last sent under. */
  requestId: string;
  text: string;
  /** A search has started on the current request (see `startsSearch`). */
  sawSearch: boolean;
  /** The current request ended on `complete`, with no search. */
  done: boolean;
  edit?: TripEditView;
  pick?: { title: string; candidates: TripCandidate[]; pickedTripId?: string };
  proposals: ActionProposal[];
  /** The message was sent again as a search. The edit it answered stays applied. */
  searchedInstead: boolean;
  notice?: TripNoticeData;
  // What the current request was sent with; Try again re-sends them.
  intent?: "search";
  tripId?: string;
}

/**
 * The turn with this event's card in it, or the same turn when the event has
 * none. Folding a replay again changes nothing. Once a search has started,
 * every event is the search's. Errors are createTripTurn's: whether one is a
 * notice depends on what the current request has drawn.
 */
export function foldTripTurnEvent(turn: TripTurn, ev: LociStreamEvent): TripTurn {
  if (turn.sawSearch) return turn;
  if (startsSearch(ev)) return { ...turn, sawSearch: true };
  switch (ev.kind) {
    case "trip_edit":
      return { ...turn, edit: toTripEditView(ev.edit, ev.message, turn.requestId) };
    case "trip_pick":
      return {
        ...turn,
        pick: {
          title: ev.message,
          candidates: ev.candidates,
          pickedTripId: turn.pick?.pickedTripId,
        },
      };
    case "action_proposal":
      if (turn.proposals.some((p) => p.id === ev.proposal.id)) return turn;
      return { ...turn, proposals: [...turn.proposals, ev.proposal] };
    case "complete":
      return turn.done ? turn : { ...turn, done: true };
    default:
      return turn;
  }
}

/** Whether the panel shows: an edit, a pick, a proposal, a notice, or done with no search. */
export function tripTurnShown(turn: TripTurn): boolean {
  return (
    !!turn.edit ||
    !!turn.pick ||
    turn.proposals.length > 0 ||
    !!turn.notice ||
    (turn.done && !turn.sawSearch)
  );
}

/** What every request from a search box carries, so the server may answer it as a trip edit. */
export function boxParams(
  requestId: string,
  extra?: { intent?: "search"; tripId?: string },
): Pick<ChatStreamParams, "requestId" | "rendersTripEdit" | "intent" | "tripId"> {
  return { requestId, rendersTripEdit: true, intent: extra?.intent, tripId: extra?.tripId };
}

/**
 * A search box's trip turn. `begin` starts one for a typed message; `resend`
 * continues it under another request (Search instead, a pick, Try again).
 * The box passes every stream event to `onEvent`; an edit is applied as it
 * arrives, before the panel draws it.
 */
export function createTripTurn(qc: QueryClient): {
  /** Reactive; null until the turn has something to show. */
  turn: () => TripTurn | null;
  /** The plain variable: right in the frame that wrote it. */
  current(): TripTurn | null;
  begin(text: string, requestId: string): void;
  resend(
    requestId: string,
    change?: { searchedInstead?: true; pickedTripId?: string; intent?: "search"; tripId?: string },
  ): void;
  /** True when the event was this turn's to answer: the caller shows no error of its own. */
  onEvent(ev: LociStreamEvent): boolean;
  reset(): void;
} {
  // Plain beside the signal: the stream's callbacks read back what the same
  // frame wrote, and a signal read lags its write.
  let cur: TripTurn | null = null;
  // The current request has drawn a card or a proposal: a drop after it has
  // nothing to try again. Per request, not per turn: a Search instead that
  // drops before any event still gets its Try again under the edit card.
  let answered = false;
  const [shown, setShown] = createSignal<TripTurn | null>(null);

  const write = (next: TripTurn | null) => {
    cur = next;
    setShown(next && tripTurnShown(next) ? next : null);
  };

  const takeError = (turn: TripTurn, ev: Extract<LociStreamEvent, { kind: "error" }>) => {
    if (ev.transport && answered) return true;
    const notice = noticeFor(ev, turn.sawSearch);
    if (notice) {
      write({ ...turn, notice });
      return true;
    }
    // The trip picked may be gone: the pick card's rows open again.
    if (turn.pick?.pickedTripId)
      write({ ...turn, pick: { ...turn.pick, pickedTripId: undefined } });
    return false;
  };

  return {
    turn: () => shown(),
    current: () => cur,
    begin(text, requestId) {
      answered = false;
      write({
        requestId,
        text,
        sawSearch: false,
        done: false,
        edit: undefined,
        pick: undefined,
        proposals: [],
        searchedInstead: false,
        notice: undefined,
        intent: undefined,
        tripId: undefined,
      });
    },
    resend(requestId, change = {}) {
      if (!cur) return;
      answered = false;
      const next: TripTurn = {
        ...cur,
        requestId,
        sawSearch: false,
        done: false,
        notice: undefined,
      };
      if (change.searchedInstead) next.searchedInstead = true;
      if (change.pickedTripId && next.pick) {
        next.pick = { ...next.pick, pickedTripId: change.pickedTripId };
      }
      if ("intent" in change) next.intent = change.intent;
      if ("tripId" in change) next.tripId = change.tripId;
      write(next);
    },
    onEvent(ev) {
      const turn = cur;
      if (!turn || turn.sawSearch) return false;
      if (ev.kind === "error") return takeError(turn, ev);
      if (isTripTurnEvent(ev)) answered = true;
      const next = foldTripTurnEvent(turn, ev);
      if (next === turn) return false;
      // Applied before its card is drawn: the card's Undo reads what apply set up.
      if (ev.kind === "trip_edit" && next.edit) applyTripEdit(qc, next.edit);
      write(next);
      return false;
    },
    reset() {
      answered = false;
      write(null);
    },
  };
}
