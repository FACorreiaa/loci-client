// A trip turn in a chat thread: the edited-trip and pick cards a turn draws,
// and the notice a turn that got no answer ends with. Pure: the hook keeps the
// turn's flags and applies the edit; this only says what the thread becomes.
//
// Every card is keyed by the request id the client sent, so a replay of the
// same request (a reconnect, Try again) replaces its card instead of adding one.
import type { TripNoticeData } from "~/components/chat/TripNotice";
import type { ChatMessage } from "~/lib/hooks/useChat";
import { EDIT_IN_FLIGHT, type LociStreamEvent } from "~/lib/streaming/chatStream";
import { isTripTurnEvent } from "~/lib/streaming/reconnect";
import { toTripEditView } from "~/lib/trips/trip-edit";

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
 * rule reconnect.ts resumes by.
 */
export const startsSearch = (ev: LociStreamEvent): boolean =>
  !isTripTurnEvent(ev) && ev.kind !== "complete" && ev.kind !== "error";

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
