// @vitest-environment happy-dom
//
// AI trip edits in the chat thread: the edited-trip, pick and notice cards,
// what Search instead, a pick and Try again send, and the turns that save no
// session.
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { streamChat, applyTripEdit } = vi.hoisted(() => ({
  streamChat: vi.fn(),
  applyTripEdit: vi.fn(),
}));

vi.mock("@/lib/api", () => ({ chatService: { streamChat } }));
vi.mock("@/lib/connect-transport", () => ({
  refreshSession: vi.fn(async () => false),
  transport: {},
}));
vi.mock("~/lib/analytics", () => ({ capture: vi.fn() }));
vi.mock("~/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@tanstack/solid-query", async (original) => ({
  ...(await original<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));
vi.mock("~/contexts/LocationContext", () => ({
  useUserLocation: () => ({ userLocation: () => null, liveFix: () => null }),
}));
vi.mock("~/lib/api/profiles", () => ({
  useDefaultSearchProfile: () => ({ data: { id: "profile-1" } }),
  useSearchProfiles: () => ({ data: [] }),
}));
vi.mock("~/lib/api/itineraries", () => ({
  useSaveItineraryMutation: () => ({ mutate: vi.fn() }),
}));
vi.mock("~/lib/api/llm", () => ({
  detectDomain: () => "general",
  useGetChatSessionsQuery: () => ({}),
  // What the stream reader maps a `complete` and a progress event with.
  mapAiCityResponse: () => undefined,
  mapGeneralCityData: () => undefined,
  mapPoi: (p: unknown) => p,
  getRunStatuses: async () => [],
}));
vi.mock("~/lib/api/authed-query", () => ({
  useAppQuery: () => ({ data: [], isError: false, isLoading: false }),
}));
vi.mock("~/lib/api/watches", () => ({
  browserTimeZone: () => "UTC",
  invalidateWatches: vi.fn(),
  toChatMessage: vi.fn(),
  watchApi: { propose: vi.fn() },
}));
// The real module, so toTripEditView has mapTrip.
vi.mock("~/lib/api/trips", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/api/trips")>()),
  rememberTrip: vi.fn(),
}));
vi.mock("~/lib/trips/apply-trip-edit", () => ({ applyTripEdit }));

import { createRoot, flush as flushWrites } from "solid-js";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  ChatIntent,
  StreamEventSchema,
  type ChatRequest,
  type StreamEvent,
} from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import type { Trip } from "~/lib/api/trips";
import { reconnectPolicy, reconnectPolicyDefaults } from "~/lib/streaming/reconnect";
import { tripEditMessageId, tripNoticeMessageId, tripPickMessageId } from "~/lib/chat/trip-turn";
import { useChat } from "./useChat";

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  flushWrites();
};

type EventInit = MessageInitShape<typeof StreamEventSchema>;
const ev = (init: EventInit): StreamEvent => create(StreamEventSchema, init);

const editEv = (eventId = "e1"): EventInit => ({
  eventId,
  message: "Added a cafe to day 2.",
  payload: { case: "tripEdit", value: { tripId: "t1", priorVersion: 3n, appliedVersion: 4n } },
});
const pickEv: EventInit = {
  eventId: "e2",
  message: "Which trip do you mean?",
  payload: {
    case: "tripPick",
    value: {
      candidates: [
        { tripId: "t1", title: "Lisbon" },
        { tripId: "t2", title: "Porto" },
      ],
    },
  },
};
const proposalEv: EventInit = {
  eventId: "e3",
  payload: {
    case: "actionProposal",
    value: {
      proposal: {
        id: "p1",
        tripId: "t1",
        summary: "Set the trip's dates.",
        action: {
          kind: { case: "setDates", value: { startDate: "2026-11-12", endDate: "2026-11-17" } },
        },
      },
    },
  },
};
const completeEv = (eventId = "e-end", sessionId = ""): EventInit => ({
  eventId,
  payload: { case: "complete", value: { sessionId } },
});

/** A stream of these events; it ends without a terminal event if none is given. */
const stream = (...events: EventInit[]) =>
  (async function* () {
    for (const e of events) yield ev(e);
  })();
const throwing = (err: unknown) =>
  // oxlint-disable-next-line require-yield -- a stream that fails before its first event
  (async function* () {
    throw err;
  })();
/** A stream that stays open until the request is aborted. */
const hanging = (signal: AbortSignal) =>
  // oxlint-disable-next-line require-yield -- it never sends anything
  (async function* () {
    await new Promise((r) => signal.addEventListener("abort", r));
  })();

/** Answers each StreamChat call with the next scripted stream, the last one again after that. */
const script = (...answers: ((signal: AbortSignal) => AsyncIterable<StreamEvent>)[]) => {
  let n = 0;
  streamChat.mockImplementation((_req: ChatRequest, o: { signal: AbortSignal }) =>
    answers[Math.min(n++, answers.length - 1)](o.signal),
  );
};

const request = (i: number) => streamChat.mock.calls[i][0] as ChatRequest;

let dispose: (() => void) | undefined;
let chat: ReturnType<typeof useChat>;
const mountChat = (opts: Parameters<typeof useChat>[0] = {}) => {
  chat = createRoot((d) => {
    dispose = d;
    return useChat(opts);
  });
  return chat;
};
const types = () => chat.messages().map((m) => m.type);
const byId = (id: string) => chat.messages().find((m) => m.id === id)!;

const say = async (text: string) => {
  chat.setCurrentMessage(text);
  // sendMessage reads the composer back from its signal.
  flushWrites();
  await chat.sendMessage();
  await flush();
};

beforeEach(() => {
  reconnectPolicy.backoffMs = [0, 0, 0];
  reconnectPolicy.editRetryMs = [0, 0, 0];
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  streamChat.mockReset();
  applyTripEdit.mockReset();
  reconnectPolicy.backoffMs = [...reconnectPolicyDefaults.backoffMs];
  reconnectPolicy.editRetryMs = [...reconnectPolicyDefaults.editRetryMs];
});

describe("a trip edit in the chat thread", () => {
  it("a chat send has no userLocation without a real position", async () => {
    script(() => stream(completeEv("e-end", "s1")));
    mountChat();
    await flush();
    await say("a day in Porto");
    expect(request(0).userLocation).toBeUndefined();
  });

  // A search turn on the same page writes both keys (the control below), so
  // their absence here is the trip turn's doing. The session id is what a
  // /chat follow-up's `complete` carries.
  it("a trip_edit turn leaves one card, applies it, and saves no session", async () => {
    script(() => stream(editEv(), completeEv("e-end", "s1")));
    mountChat();
    await flush();
    // The page's welcome line is not part of the turn.
    chat.newChat();
    await say("add a cafe to day 2");
    expect(types()).toEqual(["assistant", "user", "trip-edit"]);
    expect(applyTripEdit).toHaveBeenCalledTimes(1);
    expect(applyTripEdit.mock.calls[0][1]).toMatchObject({ key: request(0).requestId });
    expect(localStorage.getItem("localChatSessions")).toBeNull();
    expect(sessionStorage.getItem("completedStreamingSession")).toBeNull();
    expect(request(0).capabilities).toHaveLength(2);
  });

  it("a replay with new event ids does not add a second card", async () => {
    script(() => stream(editEv("e1"), editEv("e9"), completeEv()));
    mountChat({ embedded: true });
    await say("add a cafe to day 2");
    expect(types().filter((t) => t === "trip-edit")).toHaveLength(1);
  });

  it("a mixed turn reads: edit card, the proposals line, the proposal cards", async () => {
    script(() => stream(editEv(), proposalEv, completeEv()));
    mountChat({ embedded: true });
    await say("add a cafe and set the dates");
    expect(types()).toEqual(["user", "trip-edit", "assistant", "trip-action"]);
    expect(chat.messages()[2].content).toBe(
      "Here's what I can change on your trip — confirm the ones you want.",
    );
  });

  it("a turn that is only `complete` says it was handled", async () => {
    script(() => stream(completeEv("e-end", "s1")));
    mountChat();
    await say("add a cafe to day 2");
    expect(chat.messages().at(-1)!.content).toBe("That's already been handled.");
    expect(chat.isLoading()).toBe(false);
    expect(localStorage.getItem("localChatSessions")).toBeNull();
    expect(sessionStorage.getItem("completedStreamingSession")).toBeNull();
  });

  it("a search turn still ends as it always has, and saves its session", async () => {
    script(() =>
      stream(
        {
          eventId: "e0",
          payload: { case: "start", value: { sessionId: "s1", cityName: "Lisbon" } },
        },
        completeEv("e-end", "s1"),
      ),
    );
    mountChat();
    await say("3 days in Lisbon");
    const answer = chat.messages().at(-1)!;
    expect(answer).toMatchObject({ type: "assistant", hasItinerary: true, showResults: true });
    expect(answer.content).not.toBe("That's already been handled.");
    expect(JSON.parse(localStorage.getItem("localChatSessions")!)[0]).toMatchObject({ id: "s1" });
    expect(sessionStorage.getItem("completedStreamingSession")).not.toBeNull();
  });

  it("a trip turn of proposals alone still gets the proposals line", async () => {
    script(() => stream(proposalEv, completeEv("e-end", "s1")));
    mountChat();
    await flush();
    chat.newChat();
    await say("set the dates to 12 to 17 November");
    expect(types()).toEqual(["assistant", "user", "assistant", "trip-action"]);
    expect(chat.messages()[2]).toMatchObject({
      content: "Here's what I can change on your trip — confirm the ones you want.",
      showResults: false,
    });
    expect(localStorage.getItem("localChatSessions")).toBeNull();
    expect(sessionStorage.getItem("completedStreamingSession")).toBeNull();
  });

  // A session follow-up may carry a replace_plan card on its search.
  it("a continued search with results and a replace_plan card ends as a search", async () => {
    const replacePlanEv: EventInit = {
      eventId: "e3",
      payload: {
        case: "actionProposal",
        value: {
          proposal: {
            id: "p8",
            tripId: "t1",
            action: { kind: { case: "replacePlan", value: { dayCount: 3, stopCount: 12 } } },
          },
        },
      },
    };
    script(
      () =>
        stream(
          {
            eventId: "e0",
            payload: { case: "start", value: { sessionId: "s1", cityName: "Lisbon" } },
          },
          completeEv("e-end", "s1"),
        ),
      () =>
        stream(
          { eventId: "e1", payload: { case: "progress", value: { stage: "x" } } },
          {
            eventId: "e2",
            payload: { case: "generalPois", value: { pois: [{ id: "p1", name: "Alfama" }] } },
          },
          replacePlanEv,
          completeEv("e-end2", "s1"),
        ),
    );
    mountChat();
    await say("3 days in Lisbon");
    localStorage.clear();
    sessionStorage.clear();
    await say("make it more relaxed");
    expect(request(1).sessionId).toBe("s1");
    expect(types().slice(-2)).toEqual(["assistant", "trip-action"]);
    const answer = chat.messages().at(-2)!;
    expect(answer).toMatchObject({ type: "assistant", hasItinerary: true, showResults: true });
    expect(answer.content).not.toBe(
      "Here's what I can change on your trip — confirm the ones you want.",
    );
    expect(answer.streamingData?.points_of_interest).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem("localChatSessions")!)[0]).toMatchObject({ id: "s1" });
    expect(sessionStorage.getItem("completedStreamingSession")).not.toBeNull();
  });

  it("a hotel report with a proposal of its own keeps the proposals ending", async () => {
    script(() =>
      stream(
        {
          eventId: "e1",
          payload: {
            case: "hotelComparison",
            value: { report: { id: "r1", verdict: "Verdi 254.", stayProposalId: "p-stay" } },
          },
        },
        proposalEv,
        completeEv("e-end", "s1"),
      ),
    );
    mountChat();
    await flush();
    chat.newChat();
    await say("compare these two hotels");
    expect(types()).toEqual(["assistant", "user", "assistant", "hotel-report", "trip-action"]);
    expect(chat.messages()[2]).toMatchObject({
      content: "Here's what I can change on your trip — confirm the ones you want.",
      showResults: false,
    });
    expect(localStorage.getItem("localChatSessions")).toBeNull();
  });

  it("a stopped stream does not say it was handled", async () => {
    script((signal) => hanging(signal));
    mountChat({ embedded: true });
    await say("add a cafe to day 2");
    expect(chat.isLoading()).toBe(true);
    chat.stopStreaming();
    await flush();
    expect(chat.isLoading()).toBe(false);
    expect(chat.messages().some((m) => m.content === "That's already been handled.")).toBe(false);
  });

  it("the hook goes quiet once the chat is disposed", async () => {
    const onTripEdited = vi.fn();
    script(() => stream(editEv(), completeEv()));
    mountChat({ embedded: true, onTripEdited });
    await say("add a cafe to day 2");
    const { onTrip } = applyTripEdit.mock.calls[0][2] as { onTrip: (t: Trip) => void };
    onTrip({ id: "t1" } as Trip);
    expect(onTripEdited).toHaveBeenCalledTimes(1);
    dispose!();
    dispose = undefined;
    onTrip({ id: "t1" } as Trip);
    expect(onTripEdited).toHaveBeenCalledTimes(1);
  });
});

/** A stream that sends these events, then waits for `release()` before it ends on `complete`. */
const held = (...events: EventInit[]) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const answer = () =>
    (async function* () {
      for (const e of events) yield ev(e);
      await gate;
      yield ev(completeEv());
    })();
  return { answer, release: () => release() };
};

describe("a tap while a turn is sending", () => {
  it("Search instead is refused while the turn is sending, and taken once it ends", async () => {
    const first = held(editEv());
    script(first.answer, () => stream(completeEv()));
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("add a cafe to my Lisbon trip");
    const cardId = tripEditMessageId(request(0).requestId!);
    expect(byId(cardId)).toBeDefined();
    expect(chat.searchInstead(cardId)).toBe(false);
    expect(byId(cardId).searchedInstead).toBeFalsy();
    first.release();
    await flush();
    expect(chat.searchInstead(cardId)).toBe(true);
    await flush();
    expect(streamChat).toHaveBeenCalledTimes(2);
    expect(request(1)).toMatchObject({ intent: ChatIntent.SEARCH });
    // Taken once: the card is spent.
    expect(chat.searchInstead(cardId)).toBe(false);
  });

  it("a pick is refused while the turn is sending, and taken once it ends", async () => {
    const first = held(pickEv);
    script(first.answer, () => stream(editEv(), completeEv()));
    mountChat({ embedded: true });
    await say("add a cafe to my trip");
    const pickId = tripPickMessageId(request(0).requestId!);
    expect(chat.pickTrip(pickId, "t1")).toBe(false);
    expect(byId(pickId).tripPick!.pickedTripId).toBeUndefined();
    first.release();
    await flush();
    expect(chat.pickTrip(pickId, "t1")).toBe(true);
    await flush();
    expect(request(1)).toMatchObject({ tripId: "t1" });
  });
});

describe("Search instead", () => {
  // Review Focus 2
  it("Search instead sends one forced search, however often it is tapped", async () => {
    script(
      () => stream(editEv(), completeEv()),
      () => stream(completeEv()),
    );
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("add a cafe to my Lisbon trip");
    const cardId = tripEditMessageId(request(0).requestId!);
    const card = () => byId(cardId);
    chat.searchInstead(cardId);
    chat.searchInstead(cardId);
    await flush();
    expect(streamChat).toHaveBeenCalledTimes(2);
    expect(request(1)).toMatchObject({
      intent: ChatIntent.SEARCH,
      message: "add a cafe to my Lisbon trip",
    });
    expect(request(1).tripId).toBeFalsy();
    expect(request(1).requestId).not.toBe(request(0).requestId);
    expect(card().searchedInstead).toBe(true);
    expect(types().filter((t) => t === "user")).toHaveLength(1);
    // Tapped again once that search is over: still one.
    chat.searchInstead(cardId);
    await flush();
    expect(streamChat).toHaveBeenCalledTimes(2);
  });

  it("Search instead on the edit limit's notice sends the search too", async () => {
    script(
      () =>
        throwing(
          new ConnectError(
            "You've used today's 20 AI edits.",
            Code.ResourceExhausted,
            new Headers({ "x-loci-quota-reason": "edit_daily_limit" }),
          ),
        ),
      () => stream(completeEv()),
    );
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("add a cafe to my Lisbon trip");
    const noticeId = tripNoticeMessageId(request(0).requestId!);
    chat.searchInstead(noticeId);
    await flush();
    expect(request(1)).toMatchObject({ intent: ChatIntent.SEARCH });
    expect(request(1).tripId).toBeFalsy();
    expect(byId(noticeId).searchedInstead).toBe(true);
  });
});

describe("a pick", () => {
  it("a pick re-sends the message with the trip and a new id", async () => {
    script(
      () => stream(pickEv, completeEv()),
      () => stream(editEv(), completeEv()),
    );
    mountChat({ embedded: true });
    await say("add a cafe to my trip");
    const pickId = tripPickMessageId(request(0).requestId!);
    const pick = () => byId(pickId);
    expect(types()).toEqual(["user", "trip-pick"]);
    chat.pickTrip(pickId, "t1");
    await flush();
    expect(request(1)).toMatchObject({ tripId: "t1", message: request(0).message });
    expect(request(1).requestId).not.toBe(request(0).requestId);
    expect(pick().tripPick!.pickedTripId).toBe("t1");
    expect(types()).toEqual(["user", "trip-pick", "trip-edit"]);
  });

  // Review Focus 5
  it("a pick on a trip that is gone shows one error and re-opens the card", async () => {
    script(
      () => stream(pickEv, completeEv()),
      () => throwing(new ConnectError("trip not found", Code.NotFound)),
    );
    mountChat({ embedded: true });
    await say("add a cafe to my trip");
    const pickId = tripPickMessageId(request(0).requestId!);
    const pick = () => byId(pickId);
    chat.pickTrip(pickId, "t1");
    await flush();
    expect(pick().tripPick!.pickedTripId).toBeUndefined();
    expect(types().filter((t) => t === "error")).toHaveLength(1);
  });
});

describe("notices", () => {
  // Review Focus 5, after a drop
  it("a pick that drops, then Try again on a trip that is gone, re-opens the pick card", async () => {
    script(
      () => stream(pickEv, completeEv()),
      () => stream(),
      () => throwing(new ConnectError("trip not found", Code.NotFound)),
    );
    mountChat({ embedded: true });
    await say("add a cafe to my trip");
    const pickId = tripPickMessageId(request(0).requestId!);
    const pick = () => byId(pickId);
    chat.pickTrip(pickId, "t1");
    await flush();
    const noticeId = tripNoticeMessageId(request(1).requestId!);
    expect(byId(noticeId).notice).toMatchObject({ kind: "dropped" });
    // The notice's Try again re-sends this pick: the card stays picked.
    expect(pick().tripPick!.pickedTripId).toBe("t1");
    chat.retry(noticeId);
    await flush();
    expect(request(2)).toMatchObject({ requestId: request(1).requestId, tripId: "t1" });
    expect(pick().tripPick!.pickedTripId).toBeUndefined();
    expect(types().filter((t) => t === "error")).toHaveLength(1);
  });

  it("the edit limit is one notice, not an error", async () => {
    script(() =>
      throwing(
        new ConnectError(
          "You've used today's 20 AI edits.",
          Code.ResourceExhausted,
          new Headers({ "x-loci-quota-reason": "edit_daily_limit" }),
        ),
      ),
    );
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("add a cafe to day 2");
    expect(types()).toEqual(["user", "notice"]);
    expect(chat.messages()[1].notice).toMatchObject({ kind: "edit_limit" });
    expect(chat.isLoading()).toBe(false);
  });

  it("Try again reuses the request id, however often it is tapped; other words get a new one", async () => {
    script(
      () => stream(),
      () => stream(editEv(), completeEv()),
      () => stream(completeEv()),
    );
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("add a cafe to day 2");
    expect(types()).toEqual(["user", "notice"]);
    const noticeId = tripNoticeMessageId(request(0).requestId!);
    chat.retry(noticeId);
    chat.retry(noticeId);
    await flush();
    expect(streamChat).toHaveBeenCalledTimes(2);
    expect(request(1).requestId).toBe(request(0).requestId);
    expect(request(1)).toMatchObject({ message: "add a cafe to day 2", tripId: "t1" });
    expect(types().filter((t) => t === "notice")).toHaveLength(0);
    expect(types()).toEqual(["user", "trip-edit"]);
    await say("and a museum on day 3");
    expect(request(2).requestId).not.toBe(request(0).requestId);
  });

  it("the same words answered on a re-send take the notice, and its Try again, away", async () => {
    script(
      () => stream(),
      () => stream(editEv(), completeEv()),
    );
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("add a cafe to day 2");
    const noticeId = tripNoticeMessageId(request(0).requestId!);
    expect(byId(noticeId)).toBeDefined();
    await say("add a cafe to day 2");
    expect(request(1).requestId).toBe(request(0).requestId);
    expect(types()).toEqual(["user", "user", "trip-edit"]);
    chat.retry(noticeId);
    await flush();
    expect(streamChat).toHaveBeenCalledTimes(2);
  });

  it("a re-send that is only `complete` takes the notice away too", async () => {
    script(
      () => stream(),
      () => stream(completeEv()),
    );
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("add a cafe to day 2");
    const noticeId = tripNoticeMessageId(request(0).requestId!);
    await say("add a cafe to day 2");
    expect(types()).toEqual(["user", "user", "assistant"]);
    expect(chat.messages().at(-1)!.content).toBe("That's already been handled.");
    chat.retry(noticeId);
    await flush();
    expect(streamChat).toHaveBeenCalledTimes(2);
  });

  it("a re-send that turns out a search takes the notice away as it starts", async () => {
    const second = held({ eventId: "e1", payload: { case: "progress", value: { stage: "x" } } });
    script(() => stream(), second.answer);
    mountChat({ embedded: true });
    await say("3 days in Lisbon");
    const noticeId = tripNoticeMessageId(request(0).requestId!);
    await say("3 days in Lisbon");
    expect(chat.isLoading()).toBe(true);
    expect(types()).not.toContain("notice");
    second.release();
    await flush();
    chat.retry(noticeId);
    await flush();
    expect(streamChat).toHaveBeenCalledTimes(2);
  });

  it("Try again on a dropped Search instead is still a search, with no trip", async () => {
    script(
      () => stream(editEv(), completeEv()),
      () => stream(),
      () => stream(completeEv()),
    );
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("add a cafe to my Lisbon trip");
    chat.searchInstead(tripEditMessageId(request(0).requestId!));
    await flush();
    const noticeId = tripNoticeMessageId(request(1).requestId!);
    expect(byId(noticeId).notice).toMatchObject({ kind: "dropped" });
    chat.retry(noticeId);
    await flush();
    expect(request(2)).toMatchObject({
      intent: ChatIntent.SEARCH,
      requestId: request(1).requestId,
    });
    expect(request(2).tripId).toBeFalsy();
  });

  it("a drop after the edit card shows no notice and no error", async () => {
    // The turn answered, then the connection dropped; every re-send drops too.
    script(
      () => stream(editEv()),
      () => stream(),
    );
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("add a cafe to day 2");
    expect(streamChat.mock.calls.length).toBeGreaterThan(1);
    expect(types()).toEqual(["user", "trip-edit"]);
    expect(chat.isLoading()).toBe(false);
  });

  it("a drop after proposal cards alone shows no notice and no error", async () => {
    // Proposals answered the turn, then the connection dropped; every re-send drops too.
    script(
      () => stream(proposalEv),
      () => stream(),
    );
    mountChat({ embedded: true, tripId: () => "t1" });
    await say("set the dates to 12 to 17 November");
    expect(streamChat.mock.calls.length).toBeGreaterThan(1);
    expect(types()).toEqual(["user", "assistant", "trip-action"]);
    expect(chat.messages()[1].content).toBe(
      "Here's what I can change on your trip — confirm the ones you want.",
    );
    expect(chat.isLoading()).toBe(false);
  });

  it("a search that drops after progress gets the ordinary error, not a notice", async () => {
    script(() => stream({ eventId: "e1", payload: { case: "progress", value: { stage: "x" } } }));
    mountChat({ embedded: true });
    await say("3 days in Lisbon");
    expect(types()).toEqual(["user", "error"]);
  });
});

/** A search that has started, then stays open until the request is aborted. */
const started = (signal: AbortSignal) =>
  (async function* () {
    yield ev({
      eventId: "e0",
      payload: { case: "start", value: { sessionId: "s1", cityName: "Lisbon" } },
    });
    await new Promise((r) => signal.addEventListener("abort", r));
  })();
const signalOf = (i: number) => (streamChat.mock.calls[i][1] as { signal: AbortSignal }).signal;

describe("leaving a turn that is still running", () => {
  const porto = { id: "s-old", title: "Porto", cityName: "Porto", conversationHistory: [] };

  it("a conversation opened mid-stream stops the old run, and the composer and Stop work", async () => {
    script(started);
    mountChat();
    await say("3 days in Lisbon");
    expect(chat.isLoading()).toBe(true);
    chat.loadSession(porto);
    await flush();
    // Nothing runs now: the header is not left "thinking".
    expect(chat.muse().phase).not.toBe("working");
    expect(chat.isLoading()).toBe(false);
    await say("and a museum");
    expect(streamChat).toHaveBeenCalledTimes(2);
    // The old run is stopped, and nothing it still sends reaches this chat.
    expect(signalOf(0).aborted).toBe(true);
    expect(request(1)).toMatchObject({ message: "and a museum", sessionId: "s-old" });
    expect(chat.isLoading()).toBe(true);
    expect(chat.sessionId()).toBe("s-old");
    expect(localStorage.getItem("localChatSessions")).toBeNull();
    chat.stopStreaming();
    await flush();
    expect(signalOf(1).aborted).toBe(true);
    expect(chat.isLoading()).toBe(false);
  });

  it("a new chat mid-stream stops the old run, and the next message is sent", async () => {
    script(started);
    mountChat();
    await say("3 days in Lisbon");
    chat.newChat();
    await say("2 days in Porto");
    expect(streamChat).toHaveBeenCalledTimes(2);
    expect(signalOf(0).aborted).toBe(true);
    expect(request(1).sessionId).toBeFalsy();
    expect(chat.isLoading()).toBe(true);
    expect(chat.messages().map((m) => m.content)).not.toContain("That's already been handled.");
  });
});
