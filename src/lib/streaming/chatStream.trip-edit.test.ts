// The trip edit and trip pick payloads, the capability and intent that ask for
// them, and the two errors an edit can fail with.
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@/lib/api", () => ({ chatService: { streamChat: vi.fn() } }));
vi.mock("@/lib/connect-transport", () => ({
  refreshSession: vi.fn(async () => false),
  transport: {},
}));
vi.mock("~/lib/analytics", () => ({ capture: vi.fn() }));

import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  ActionProposalSchema,
  ChatIntent,
  ClientCapability,
  StreamEventSchema,
  TripEditPayloadSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { parseStreamError } from "@/lib/errors";
import { chatService } from "@/lib/api";
import { refreshSession } from "@/lib/connect-transport";
import {
  buildRequest,
  isSearchEvent,
  mapProtoEvent,
  streamChatEvents,
  terminalError,
} from "./chatStream";

describe("trip edit on the chat stream", () => {
  it("lists TRIP_EDIT only for a surface that draws the card", () => {
    expect(buildRequest({ message: "m", rendersTripEdit: true }).capabilities).toEqual([
      ClientCapability.TRIP_EDIT,
    ]);
    expect(
      buildRequest({ message: "m", rendersHotelComparison: true, rendersTripEdit: true })
        .capabilities,
    ).toEqual([ClientCapability.HOTEL_COMPARISON, ClientCapability.TRIP_EDIT]);
    expect(buildRequest({ message: "m" }).capabilities).toEqual([]);
  });

  it("sends intent only for a forced search", () => {
    expect(buildRequest({ message: "m", intent: "search" }).intent).toBe(ChatIntent.SEARCH);
    expect(buildRequest({ message: "m" }).intent).toBe(ChatIntent.UNSPECIFIED);
  });

  it("maps trip_edit and trip_pick and keeps the event message", () => {
    const edit = create(StreamEventSchema, {
      message: "Added Time Out Market to day 1.",
      payload: { case: "tripEdit", value: { tripId: "t1", priorVersion: 3n, appliedVersion: 4n } },
    });
    expect(mapProtoEvent(edit)).toMatchObject({
      kind: "trip_edit",
      message: "Added Time Out Market to day 1.",
    });
    const pick = create(StreamEventSchema, {
      message: "Which trip do you mean?",
      payload: { case: "tripPick", value: { candidates: [{ tripId: "t1", title: "Lisbon" }] } },
    });
    expect(mapProtoEvent(pick)).toMatchObject({
      kind: "trip_pick",
      message: "Which trip do you mean?",
    });
  });

  it("carries the edit cap's reason and the server's own words", () => {
    const text = "You've used today's 20 AI edits. Edit the trip by hand, or try again tomorrow.";
    const err = new ConnectError(
      text,
      Code.ResourceExhausted,
      new Headers({ "x-loci-quota-reason": "edit_daily_limit" }),
    );
    expect(terminalError(err, err)).toMatchObject({
      quotaReason: "edit_daily_limit",
      userMessage: text,
      retryable: false,
    });
  });

  it("names a second send while the first is running, for a capable request only", () => {
    const err = new ConnectError(
      "Still working on your last message. Try again in a moment.",
      Code.Aborted,
    );
    expect(terminalError(err, err, { tripEdit: true })).toMatchObject({
      internalCode: "edit_in_flight",
      retryable: true,
      userMessage: "Still working on your last message. Try again in a moment.",
    });
    expect(terminalError(err, err).internalCode).toBe("Aborted");
  });

  it("knows a search event from a trip event", () => {
    expect(isSearchEvent({ kind: "start", sessionId: "s1", domain: "itinerary" })).toBe(true);
    expect(isSearchEvent({ kind: "progress", stage: "x" })).toBe(false);
    expect(isSearchEvent({ kind: "complete", sessionId: "" })).toBe(false);
    expect(
      isSearchEvent({ kind: "trip_edit", edit: create(TripEditPayloadSchema, {}), message: "" }),
    ).toBe(false);
    expect(
      isSearchEvent({ kind: "action_proposal", proposal: create(ActionProposalSchema, {}) }),
    ).toBe(false);
  });

  describe("after the one-shot refresh and reopen fails", () => {
    const text = "You've used today's 20 AI edits. Edit the trip by hand, or try again tomorrow.";
    const run = async (rendersTripEdit?: boolean) => {
      vi.mocked(refreshSession).mockResolvedValueOnce(true);
      vi.mocked(chatService.streamChat)
        .mockImplementationOnce(() => {
          throw new ConnectError("expired", Code.Unauthenticated);
        })
        .mockImplementationOnce(() => {
          throw new ConnectError(
            text,
            Code.ResourceExhausted,
            new Headers({ "x-loci-quota-reason": "edit_daily_limit" }),
          );
        });
      const out = [];
      for await (const e of streamChatEvents({ message: "m", rendersTripEdit })) out.push(e);
      return out;
    };

    it("keeps the edit cap's reason for a request that asked for trip edits", async () => {
      expect(await run(true)).toEqual([
        expect.objectContaining({
          kind: "error",
          quotaReason: "edit_daily_limit",
          retryable: false,
          userMessage: text,
        }),
      ]);
    });

    it("builds the error it always built for a request that did not", async () => {
      expect(await run()).toEqual([
        {
          kind: "error",
          userMessage: parseStreamError(text).userMessage,
          internalCode: "ResourceExhausted",
          retryable: false,
        },
      ]);
    });
  });
});
