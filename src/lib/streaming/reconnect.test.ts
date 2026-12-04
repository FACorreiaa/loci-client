// streamWithReconnect over a trip-edit turn: a handled turn is re-sent with
// the same request id, never resumed or polled like a search, and the
// server's "still working on your last message" is waited out.

import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { create } from "@bufbuild/protobuf";
import {
  ActionProposalSchema,
  TripEditPayloadSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import type { ChatStreamParams, LociStreamEvent } from "./chatStream";

const { getRunStatuses } = vi.hoisted(() => ({ getRunStatuses: vi.fn() }));
vi.mock("../api/llm", () => ({ getRunStatuses }));

// Each call to streamChatEvents plays the next script, then returns.
let scripts: LociStreamEvent[][] = [];
let calls: ChatStreamParams[] = [];
const script = (...s: LociStreamEvent[][]) => {
  scripts = s;
};

vi.mock("./chatStream", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./chatStream")>();
  return {
    ...actual,
    streamChatEvents: (params: ChatStreamParams) => {
      calls.push(params);
      const events = scripts.shift() ?? [];
      return (async function* () {
        yield* events;
      })();
    },
  };
});

import {
  reconnectPolicy,
  reconnectPolicyDefaults,
  streamWithEditRecovery,
  streamWithReconnect,
} from "./reconnect";

const collect = async (gen: AsyncGenerator<LociStreamEvent>) => {
  const out: LociStreamEvent[] = [];
  for await (const ev of gen) out.push(ev);
  return out;
};

const tripEdit = (eventId: string): LociStreamEvent => ({
  kind: "trip_edit",
  edit: create(TripEditPayloadSchema, { tripId: "t1" }),
  message: "",
  eventId,
});
const proposal = (eventId: string): LociStreamEvent => ({
  kind: "action_proposal",
  proposal: create(ActionProposalSchema, {}),
  eventId,
});
const complete = (eventId: string): LociStreamEvent => ({
  kind: "complete",
  sessionId: "",
  eventId,
});
const start = (sessionId: string, eventId: string): LociStreamEvent => ({
  kind: "start",
  sessionId,
  domain: "itinerary",
  eventId,
});
const itinerary = (eventId: string): LociStreamEvent => ({
  kind: "itinerary",
  cityResponse: {
    general_city_data: { city: "Lisbon", country: "Portugal" } as any,
    points_of_interest: [],
    itinerary_response: { itinerary_name: "", overall_description: "", points_of_interest: [] },
    session_id: "s1",
  },
  eventId,
});
const progress = (eventId: string): LociStreamEvent => ({
  kind: "progress",
  stage: "thinking",
  eventId,
});
const transportError = (): LociStreamEvent => ({
  kind: "error",
  userMessage: "Connection lost",
  internalCode: "Unknown",
  retryable: true,
  transport: true,
});
const inFlight = (): LociStreamEvent => ({
  kind: "error",
  userMessage: "Still working on your last message. Try again in a moment.",
  internalCode: "edit_in_flight",
  retryable: true,
});
// Aborted as terminalError maps it for a request without the capability.
const aborted = (): LociStreamEvent => ({
  kind: "error",
  userMessage: "Something went wrong.",
  internalCode: "Aborted",
  retryable: false,
});

beforeEach(() => {
  scripts = [];
  calls = [];
  getRunStatuses.mockReset();
  reconnectPolicy.backoffMs = [0, 0, 0];
  reconnectPolicy.editRetryMs = [0, 0, 0];
  reconnectPolicy.pollIntervalMs = 0;
  reconnectPolicy.pollTimeoutMs = 50;
});

describe("streamWithReconnect over a trip-edit turn", () => {
  it("pins the Aborted retry at 2, 4 and 8 seconds", () => {
    expect(reconnectPolicyDefaults.editRetryMs).toEqual([2000, 4000, 8000]);
  });

  // Review Focus 1
  it("re-sends, never resumes, after a drop that follows a trip_edit in a continued session", async () => {
    script([tripEdit("e1"), transportError()], [tripEdit("e9"), complete("e10")]);
    const out = await collect(
      streamWithReconnect({
        message: "add a cafe",
        requestId: "r1",
        sessionId: "s1",
        rendersTripEdit: true,
      }),
    );
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ requestId: "r1", sessionId: "s1" });
    expect(calls[1].resumeToken).toBeUndefined();
    expect(getRunStatuses).not.toHaveBeenCalled();
    expect(out.map((e) => e.kind)).toEqual(["trip_edit", "trip_edit", "complete"]);
  });

  it("still resumes a search that has started", async () => {
    script([start("s1", "e1"), itinerary("e2"), transportError()], [complete("e3")]);
    await collect(
      streamWithReconnect({ message: "3 days in Lisbon", requestId: "r1", rendersTripEdit: true }),
    );
    expect(calls[1]).toMatchObject({ sessionId: "s1", resumeToken: "e2" });
  });

  it("retries Aborted three times, then surfaces it", async () => {
    script([inFlight()], [inFlight()], [inFlight()], [inFlight()]);
    const out = await collect(
      streamWithReconnect({ message: "m", requestId: "r1", rendersTripEdit: true }),
    );
    expect(calls).toHaveLength(4);
    expect(calls.every((c) => c.requestId === "r1")).toBe(true);
    expect(out.at(-1)).toMatchObject({ kind: "error", internalCode: "edit_in_flight" });
  });

  it("passes a drop before any event through and sends nothing again, also in a continued session", async () => {
    script([transportError()]);
    const out = await collect(
      streamWithReconnect({
        message: "m",
        requestId: "r1",
        sessionId: "s1",
        rendersTripEdit: true,
      }),
    );
    expect(calls).toHaveLength(1);
    expect(getRunStatuses).not.toHaveBeenCalled();
    expect(out).toEqual([expect.objectContaining({ kind: "error", transport: true })]);
  });

  // Review Focus 1
  it("never resumes or polls once the re-sends of an edit turn are used up", async () => {
    script(
      [tripEdit("e1"), transportError()],
      [tripEdit("e2"), transportError()],
      [tripEdit("e3"), transportError()],
      [tripEdit("e4"), transportError()],
    );
    const out = await collect(
      streamWithReconnect({
        message: "add a cafe",
        requestId: "r1",
        sessionId: "s1",
        rendersTripEdit: true,
      }),
    );
    expect(calls).toHaveLength(4);
    expect(calls.every((c) => c.resumeToken === undefined)).toBe(true);
    expect(getRunStatuses).not.toHaveBeenCalled();
    expect(out.at(-1)).toMatchObject({ kind: "error", transport: true });
  });

  it("does not retry Aborted for a request without the capability", async () => {
    script([aborted()]);
    await collect(streamWithReconnect({ message: "m", requestId: "r1" }));
    expect(calls).toHaveLength(1);
  });

  it("re-sends a handled turn whose re-send drops before any event", async () => {
    // The server replays a handled turn under new event ids.
    script(
      [tripEdit("e1"), transportError()],
      [transportError()],
      [tripEdit("e7"), complete("e8")],
    );
    const out = await collect(
      streamWithReconnect({ message: "add a cafe", requestId: "r1", rendersTripEdit: true }),
    );
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.resumeToken === undefined)).toBe(true);
    // The replayed trip_edit is yielded again; consumers fold it by request id.
    expect(out.filter((e) => e.kind === "trip_edit").map((e) => e.eventId)).toEqual(["e1", "e7"]);
    expect(out.at(-1)).toMatchObject({ kind: "complete" });
  });

  it("waits out Aborted on a re-send", async () => {
    script([tripEdit("e1"), transportError()], [inFlight()], [tripEdit("e5"), complete("e6")]);
    const out = await collect(
      streamWithReconnect({ message: "add a cafe", requestId: "r1", rendersTripEdit: true }),
    );
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.requestId === "r1")).toBe(true);
    expect(out.at(-1)).toMatchObject({ kind: "complete" });
  });

  it("resumes, never re-sends, a resumed search whose replay tail is a proposal", async () => {
    // A resume token exists only for a search: a re-send without it would
    // start that search over and charge it again.
    script(
      [start("s1", "e1"), itinerary("e2"), transportError()],
      [proposal("e3"), transportError()],
      [complete("e4")],
    );
    await collect(
      streamWithReconnect({ message: "3 days in Lisbon", requestId: "r1", rendersTripEdit: true }),
    );
    expect(calls).toHaveLength(3);
    expect(calls[2]).toMatchObject({ sessionId: "s1", resumeToken: "e3" });
  });

  it("leaves a proposal turn without the capability to resume as before", async () => {
    script([proposal("e1"), transportError()], [complete("e2")]);
    await collect(streamWithReconnect({ message: "m", requestId: "r1", sessionId: "s1" }));
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ sessionId: "s1", resumeToken: "e1" });
  });

  it("keeps the resume token when it waits out Aborted on a resume", async () => {
    script([inFlight()], [complete("e3")]);
    await collect(
      streamWithEditRecovery({
        message: "m",
        requestId: "r1",
        sessionId: "s1",
        resumeToken: "e2",
        rendersTripEdit: true,
      }),
    );
    expect(calls).toHaveLength(2);
    expect(calls[1].resumeToken).toBe("e2");
  });

  it("resumes a continued-session search that has sent only progress", async () => {
    // A continued session's search sends progress first and never a `start`.
    script([progress("e1"), progress("e2"), transportError()], [complete("e3")]);
    await collect(
      streamWithReconnect({
        message: "m",
        requestId: "r1",
        sessionId: "s1",
        rendersTripEdit: true,
      }),
    );
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ sessionId: "s1", resumeToken: "e2" });
  });

  it("passes everything else through untouched", async () => {
    const events = [start("s1", "e1"), itinerary("e2"), complete("e3")];
    script(events);
    const out = await collect(
      streamWithEditRecovery({ message: "m", requestId: "r1", rendersTripEdit: true }),
    );
    expect(out).toEqual(events);
    expect(calls).toHaveLength(1);
  });
});
