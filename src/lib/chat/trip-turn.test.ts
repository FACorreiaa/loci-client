// The thread half of a trip turn: which errors become a notice, and how the
// edit, pick and notice messages fold into the conversation. And the box half:
// the one turn a search box's panel shows.
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { applyTripEdit } = vi.hoisted(() => ({ applyTripEdit: vi.fn() }));

vi.mock("@/lib/api", () => ({ chatService: { streamChat: vi.fn() } }));
vi.mock("@/lib/connect-transport", () => ({
  refreshSession: vi.fn(async () => false),
  transport: {},
}));
vi.mock("~/lib/analytics", () => ({ capture: vi.fn() }));
vi.mock("~/lib/trips/apply-trip-edit", () => ({ applyTripEdit }));

import { flush } from "solid-js";
import type { QueryClient } from "@tanstack/solid-query";
import { create } from "@bufbuild/protobuf";
import {
  ActionProposalSchema,
  TripEditPayloadSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { EDIT_IN_FLIGHT, type LociStreamEvent } from "~/lib/streaming/chatStream";
import { createRetryIds } from "~/lib/streaming/retry-id";
import type { ChatMessage } from "~/lib/hooks/useChat";
import {
  HANDLED_MESSAGE,
  boxParams,
  createBoxTripHandlers,
  createTripTurn,
  foldTripMessages,
  foldTripTurnEvent,
  noticeFor,
  startsSearch,
  tripEditMessageId,
  tripNoticeMessageId,
  tripPickMessageId,
  tripTurnShown,
  type ThreadTurn,
  type TripTurn,
} from "./trip-turn";

type ErrorEvent = Extract<LociStreamEvent, { kind: "error" }>;

const inFlight: ErrorEvent = {
  kind: "error",
  userMessage: "Still working on your last message.",
  internalCode: EDIT_IN_FLIGHT,
  retryable: true,
};
const transportError: ErrorEvent = {
  kind: "error",
  userMessage: "The connection dropped before the search finished.",
  internalCode: "stream_ended",
  retryable: true,
  transport: true,
};

const at = new Date("2026-12-04T10:00:00Z");
const user: ChatMessage = { id: "u1", type: "user", content: "add a cafe", timestamp: at };
const placeholder: ChatMessage = {
  id: "p1",
  type: "assistant",
  content: "",
  timestamp: at,
  streaming: true,
};
const turn: ThreadTurn = {
  requestId: "r1",
  text: "add a cafe",
  sawSearch: false,
  beforeId: placeholder.id,
  tripId: "t1",
};
const editEvent: LociStreamEvent = {
  kind: "trip_edit",
  eventId: "e1",
  message: "Added a cafe to day 2.",
  edit: create(TripEditPayloadSchema, { tripId: "t1", priorVersion: 3n, appliedVersion: 4n }),
};
const pickEvent: LociStreamEvent = {
  kind: "trip_pick",
  eventId: "e2",
  message: "Which trip do you mean?",
  candidates: [],
};

describe("noticeFor", () => {
  it("classifies the three notices", () => {
    expect(
      noticeFor(
        {
          kind: "error",
          quotaReason: "edit_daily_limit",
          userMessage: "cap",
          internalCode: "ResourceExhausted",
          retryable: false,
        },
        false,
      ),
    ).toEqual({ kind: "edit_limit", message: "cap" });
    expect(noticeFor(inFlight, false)?.kind).toBe("in_flight");
    expect(noticeFor(transportError, false)?.kind).toBe("dropped");
    expect(noticeFor(transportError, true)).toBeUndefined();
  });

  it("leaves every other error, and every other event, to the turn", () => {
    expect(
      noticeFor(
        { kind: "error", userMessage: "x", internalCode: "NotFound", retryable: false },
        false,
      ),
    ).toBeUndefined();
    expect(noticeFor({ kind: "progress", stage: "x" }, false)).toBeUndefined();
  });
});

describe("startsSearch", () => {
  it("is any event but a trip event or the turn's end", () => {
    expect(startsSearch({ kind: "progress", stage: "x" })).toBe(true);
    expect(startsSearch({ kind: "start", sessionId: "s", domain: "general" })).toBe(true);
    expect(startsSearch(editEvent)).toBe(false);
    expect(startsSearch(pickEvent)).toBe(false);
    expect(startsSearch({ kind: "complete", sessionId: "" })).toBe(false);
    expect(startsSearch(inFlight)).toBe(false);
  });
});

describe("foldTripMessages", () => {
  it("folding the same trip_edit twice keeps one card, before the placeholder", () => {
    const once = foldTripMessages([user, placeholder], editEvent, turn);
    expect(once.map((m) => m.id)).toEqual([user.id, "trip-edit-r1", placeholder.id]);
    expect(
      foldTripMessages(once, { ...editEvent, eventId: "e9" }, turn).filter(
        (m) => m.type === "trip-edit",
      ),
    ).toHaveLength(1);
  });

  it("a replay keeps the card where it was and keeps Searched instead", () => {
    const once = foldTripMessages([user, placeholder], editEvent, turn).map((m) =>
      m.type === "trip-edit" ? { ...m, searchedInstead: true } : m,
    );
    const twice = foldTripMessages([...once, { ...placeholder, id: "p2" }], editEvent, turn);
    expect(twice.map((m) => m.id)).toEqual([user.id, "trip-edit-r1", placeholder.id, "p2"]);
    expect(twice[1].searchedInstead).toBe(true);
  });

  it("every card carries what its request was sent with", () => {
    const sent: ThreadTurn = { ...turn, intent: "search", tripId: null };
    const [, card] = foldTripMessages([user, placeholder], editEvent, sent, at);
    expect(card).toMatchObject({
      id: tripEditMessageId("r1"),
      type: "trip-edit",
      timestamp: at,
      requestId: "r1",
      requestText: "add a cafe",
      requestIntent: "search",
      requestTripId: null,
      tripEdit: { key: "r1", tripId: "t1", state: "applied" },
    });
  });

  it("a pick goes before the placeholder with the server's question", () => {
    const next = foldTripMessages([user, placeholder], pickEvent, turn);
    expect(next.map((m) => m.id)).toEqual([user.id, tripPickMessageId("r1"), placeholder.id]);
    expect(next[1]).toMatchObject({
      type: "trip-pick",
      tripPick: { title: "Which trip do you mean?", candidates: [] },
      requestText: "add a cafe",
    });
  });

  it("a notice goes at the end", () => {
    const next = foldTripMessages([user, placeholder], inFlight, turn);
    expect(next.map((m) => m.id)).toEqual([user.id, placeholder.id, tripNoticeMessageId("r1")]);
    expect(next[2]).toMatchObject({
      type: "notice",
      notice: { kind: "in_flight" },
      requestId: "r1",
      requestTripId: "t1",
    });
  });

  it("returns the same array when nothing changes", () => {
    const thread = [user, placeholder];
    expect(foldTripMessages(thread, { kind: "progress", stage: "x" }, turn)).toBe(thread);
    expect(foldTripMessages(thread, transportError, { ...turn, sawSearch: true })).toBe(thread);
  });

  it("has the line for a turn that was already handled", () => {
    expect(HANDLED_MESSAGE).toBe("That's already been handled.");
  });
});

const proposalEvent: LociStreamEvent = {
  kind: "action_proposal",
  eventId: "e3",
  proposal: create(ActionProposalSchema, { id: "p1", tripId: "t1", summary: "Set the dates." }),
};
const limitError: ErrorEvent = {
  kind: "error",
  quotaReason: "edit_daily_limit",
  userMessage: "You've used today's 20 AI edits.",
  internalCode: "ResourceExhausted",
  retryable: false,
};
const notFoundError: ErrorEvent = {
  kind: "error",
  userMessage: "trip not found",
  internalCode: "NotFound",
  retryable: false,
};
const empty: TripTurn = {
  requestId: "r1",
  text: "add a cafe",
  sawSearch: false,
  done: false,
  proposals: [],
  searchedInstead: false,
};
const qc = {} as QueryClient;

afterEach(() => applyTripEdit.mockReset());

describe("boxParams", () => {
  it("boxParams always lists the capability", () => {
    expect(boxParams("r1")).toEqual({
      requestId: "r1",
      rendersTripEdit: true,
      intent: undefined,
      tripId: undefined,
    });
    expect(boxParams("r2", { intent: "search" }).intent).toBe("search");
    expect(boxParams("r3", { tripId: "t1" }).tripId).toBe("t1");
  });
});

describe("foldTripTurnEvent", () => {
  it("folds an edit, then proposals, once each", () => {
    let t = foldTripTurnEvent(empty, editEvent);
    t = foldTripTurnEvent(t, proposalEvent);
    expect(foldTripTurnEvent(foldTripTurnEvent(t, editEvent), proposalEvent)).toEqual(t);
    expect(t.proposals).toHaveLength(1);
    expect(t.edit!.key).toBe("r1");
  });

  it("returns the same turn when nothing changes", () => {
    const t = foldTripTurnEvent(empty, proposalEvent);
    expect(foldTripTurnEvent(t, proposalEvent)).toBe(t);
    // A search event is no card, but it does mark the turn a search.
    expect(foldTripTurnEvent(t, { kind: "token", text: "x" }).sawSearch).toBe(true);
    const searching = { ...t, sawSearch: true };
    expect(foldTripTurnEvent(searching, editEvent)).toBe(searching);
    expect(foldTripTurnEvent(searching, { kind: "complete", sessionId: "" })).toBe(searching);
  });

  it("a replayed pick keeps the trip already picked", () => {
    const t = foldTripTurnEvent(empty, pickEvent);
    const picked = { ...t, pick: { ...t.pick!, pickedTripId: "t1" } };
    expect(foldTripTurnEvent(picked, pickEvent).pick!.pickedTripId).toBe("t1");
  });
});

describe("tripTurnShown", () => {
  it("is an edit, a pick, a proposal, a notice, or done with no search event", () => {
    expect(tripTurnShown(empty)).toBe(false);
    expect(tripTurnShown(foldTripTurnEvent(empty, editEvent))).toBe(true);
    expect(tripTurnShown(foldTripTurnEvent(empty, pickEvent))).toBe(true);
    expect(tripTurnShown(foldTripTurnEvent(empty, proposalEvent))).toBe(true);
    expect(tripTurnShown({ ...empty, notice: { kind: "dropped", message: "" } })).toBe(true);
    expect(tripTurnShown({ ...empty, done: true })).toBe(true);
    expect(tripTurnShown({ ...empty, done: true, sawSearch: true })).toBe(false);
  });
});

describe("createTripTurn", () => {
  it("leaves a search alone once it has started", () => {
    const box = createTripTurn(qc);
    box.begin("3 days in Lisbon", "r1");
    box.onEvent({ kind: "start", sessionId: "s1", domain: "itinerary" });
    expect(box.onEvent(transportError)).toBe(false);
    box.onEvent({ kind: "complete", sessionId: "s1" });
    flush();
    expect(box.turn()).toBeNull();
  });

  it("is null until the turn draws something", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe", "r1");
    flush();
    expect(box.turn()).toBeNull();
    expect(box.current()).toMatchObject({ requestId: "r1", text: "add a cafe" });
    box.onEvent(editEvent);
    flush();
    expect(box.turn()!.edit!.key).toBe("r1");
    box.begin("add a museum", "r2");
    flush();
    expect(box.turn()).toBeNull();
  });

  it("applies an edit as it arrives, with the view the panel draws", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe", "r1");
    box.onEvent(editEvent);
    expect(applyTripEdit).toHaveBeenCalledTimes(1);
    expect(applyTripEdit.mock.calls[0][0]).toBe(qc);
    expect(applyTripEdit.mock.calls[0][1]).toBe(box.current()!.edit);
  });

  it("takes the edit limit as its own notice", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe", "r1");
    expect(box.onEvent(limitError)).toBe(true);
    flush();
    expect(box.turn()!.notice!.kind).toBe("edit_limit");
  });

  it("a drop after this request's card is answered: no notice, and nothing for the caller", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe", "r1");
    box.onEvent(proposalEvent);
    expect(box.onEvent(transportError)).toBe(true);
    expect(box.current()!.notice).toBeUndefined();
  });

  it("a drop on Search instead, before any event, is a notice: the edit was the last request's", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe", "r1");
    box.onEvent(editEvent);
    box.resend("r2", { searchedInstead: true, intent: "search", tripId: undefined });
    expect(box.onEvent(transportError)).toBe(true);
    expect(box.current()!.notice).toEqual({ kind: "dropped", message: "" });
  });

  // Review Focus 4
  it("a replayed edit in the panel is applied through the same key", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe", "r1");
    box.onEvent(editEvent);
    box.resend("r1");
    box.onEvent({ ...editEvent, eventId: "e9" });
    expect(applyTripEdit.mock.calls.map((c) => c[1].key)).toEqual(["r1", "r1"]);
  });

  it("resend keeps what the request was sent with unless told otherwise", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe", "r1");
    box.onEvent(editEvent);
    box.resend("r2", { searchedInstead: true, intent: "search" });
    box.onEvent(transportError);
    box.resend("r2");
    expect(box.current()).toMatchObject({
      requestId: "r2",
      intent: "search",
      tripId: undefined,
      notice: undefined,
      searchedInstead: true,
      sawSearch: false,
      done: false,
    });
  });

  it("a pick goes out with its trip, and the pick card shows it", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe to my trip", "r1");
    box.onEvent(pickEvent);
    box.resend("r2", { pickedTripId: "t1", tripId: "t1" });
    flush();
    expect(box.turn()).toMatchObject({ requestId: "r2", tripId: "t1" });
    expect(box.turn()!.pick!.pickedTripId).toBe("t1");
  });

  // Review Focus 5
  it("a pick that fails re-opens the pick card", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe to my trip", "r1");
    box.onEvent(pickEvent);
    box.resend("r2", { pickedTripId: "t1" });
    expect(box.onEvent(notFoundError)).toBe(false);
    flush();
    expect(box.turn()!.pick!.pickedTripId).toBeUndefined();
  });

  it("a turn with only `complete` is shown, as handled", () => {
    const box = createTripTurn(qc);
    box.begin("add a cafe", "r1");
    box.onEvent({ kind: "complete", sessionId: "" });
    flush();
    expect(box.turn()).toMatchObject({ done: true, sawSearch: false });
  });

  it("an event with no turn begun is not the box's", () => {
    const box = createTripTurn(qc);
    expect(box.onEvent(limitError)).toBe(false);
    box.begin("add a cafe", "r1");
    box.onEvent(editEvent);
    box.reset();
    flush();
    expect(box.turn()).toBeNull();
    expect(box.current()).toBeNull();
    expect(box.onEvent(limitError)).toBe(false);
  });
});

const setup = (busy = () => false) => {
  const tripTurn = createTripTurn(qc);
  const run = vi.fn();
  const box = createBoxTripHandlers({ tripTurn, retryIds: createRetryIds(), run, busy });
  return { tripTurn, run, box };
};
/** The request id of `run`'s call `i`. */
const sentId = (run: ReturnType<typeof vi.fn>, i: number) => run.mock.calls[i][1] as string;

describe("createBoxTripHandlers", () => {
  it("a typed message begins the turn under its id and is sent with no extra", () => {
    const { tripTurn, run, box } = setup();
    box.submit("add a cafe");
    expect(run).toHaveBeenCalledWith("add a cafe", sentId(run, 0));
    expect(run.mock.calls[0]).toHaveLength(2);
    expect(tripTurn.current()).toMatchObject({ requestId: sentId(run, 0), text: "add a cafe" });
  });

  it("Search instead: a new id, a forced search with no trip, the edit kept", () => {
    const { tripTurn, run, box } = setup();
    box.submit("add a cafe");
    box.onEvent(editEvent, sentId(run, 0));
    expect(box.searchInstead()).toBe(true);
    expect(sentId(run, 1)).not.toBe(sentId(run, 0));
    expect(run.mock.calls[1]).toEqual(["add a cafe", sentId(run, 1), { intent: "search" }]);
    expect(tripTurn.current()).toMatchObject({
      requestId: sentId(run, 1),
      searchedInstead: true,
      intent: "search",
      tripId: undefined,
    });
    expect(tripTurn.current()!.edit).toBeDefined();
  });

  it("a pick: a new id, about the trip picked", () => {
    const { tripTurn, run, box } = setup();
    box.submit("add a cafe to my trip");
    box.onEvent(pickEvent, sentId(run, 0));
    expect(box.pick("t1")).toBe(true);
    expect(sentId(run, 1)).not.toBe(sentId(run, 0));
    expect(run.mock.calls[1]).toEqual(["add a cafe to my trip", sentId(run, 1), { tripId: "t1" }]);
    expect(tripTurn.current()).toMatchObject({ tripId: "t1", pick: { pickedTripId: "t1" } });
  });

  it("Try again: the same id, with what the failed request was sent with", () => {
    const { run, box } = setup();
    box.submit("add a cafe");
    box.onEvent(editEvent, sentId(run, 0));
    box.searchInstead();
    box.onEvent(transportError, sentId(run, 1));
    expect(box.retry()).toBe(true);
    expect(run.mock.calls[2]).toEqual([
      "add a cafe",
      sentId(run, 1),
      { intent: "search", tripId: undefined },
    ]);
  });

  it("refuses every tap while the box has a request open, and sends nothing", () => {
    let busy = false;
    const { run, box } = setup(() => busy);
    box.submit("add a cafe to my trip");
    box.onEvent(pickEvent, sentId(run, 0));
    busy = true;
    expect(box.searchInstead()).toBe(false);
    expect(box.pick("t1")).toBe(false);
    expect(box.retry()).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    busy = false;
    expect(box.pick("t1")).toBe(true);
  });

  it("refuses every tap with no turn", () => {
    const { run, box } = setup();
    expect(box.searchInstead()).toBe(false);
    expect(box.pick("t1")).toBe(false);
    expect(box.retry()).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("a notice keeps the typed message's id for the same words; `complete` lets it go", () => {
    const { run, box } = setup();
    box.submit("add a cafe");
    expect(box.onEvent(transportError, sentId(run, 0))).toBe(true);
    box.submit("add a cafe");
    expect(sentId(run, 1)).toBe(sentId(run, 0));
    box.onEvent({ kind: "complete", sessionId: "" }, sentId(run, 1));
    box.submit("add a cafe");
    expect(sentId(run, 2)).not.toBe(sentId(run, 0));
  });

  it("a panel request's notice does not hand its id to the typed words", () => {
    const { run, box } = setup();
    box.submit("add a cafe");
    box.onEvent(editEvent, sentId(run, 0));
    box.onEvent({ kind: "complete", sessionId: "" }, sentId(run, 0));
    box.searchInstead();
    box.onEvent(transportError, sentId(run, 1));
    box.submit("add a cafe");
    expect(sentId(run, 2)).not.toBe(sentId(run, 0));
    expect(sentId(run, 2)).not.toBe(sentId(run, 1));
  });
});
