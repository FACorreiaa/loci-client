// The thread half of a trip turn: which errors become a notice, and how the
// edit, pick and notice messages fold into the conversation.
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@/lib/api", () => ({ chatService: { streamChat: vi.fn() } }));
vi.mock("@/lib/connect-transport", () => ({
  refreshSession: vi.fn(async () => false),
  transport: {},
}));
vi.mock("~/lib/analytics", () => ({ capture: vi.fn() }));

import { create } from "@bufbuild/protobuf";
import { TripEditPayloadSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { EDIT_IN_FLIGHT, type LociStreamEvent } from "~/lib/streaming/chatStream";
import type { ChatMessage } from "~/lib/hooks/useChat";
import {
  HANDLED_MESSAGE,
  foldTripMessages,
  noticeFor,
  startsSearch,
  tripEditMessageId,
  tripNoticeMessageId,
  tripPickMessageId,
  type ThreadTurn,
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
