// The 4th concurrent search is refused with ResourceExhausted and a message
// written for people. It used to be reworded as "AI service is busy. Please
// try again in 60 seconds." and marked retryable, so the cap was never shown.
import { describe, expect, it, vi } from "vite-plus/test";
import { Code, ConnectError } from "@connectrpc/connect";

const { streamChat } = vi.hoisted(() => ({ streamChat: vi.fn() }));

vi.mock("@/lib/api", () => ({ chatService: { streamChat } }));
vi.mock("@/lib/connect-transport", () => ({
  refreshSession: vi.fn(async () => false),
  transport: {},
}));
vi.mock("~/lib/analytics", () => ({ capture: vi.fn() }));

import { create } from "@bufbuild/protobuf";
import { StreamEventSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import {
  AccessibilityNoteSeverity,
  AccessibilityNoteSource,
} from "@buf/loci_loci-proto.bufbuild_es/loci/poi/poi_pb.js";
import { capture } from "~/lib/analytics";
import { mapProtoEvent, streamChatEvents, terminalError } from "./chatStream";

const CAP = "You have 3 searches running — wait for one to finish";

// An async iterable whose first next() rejects, the way a refused stream does.
const failWith = (reason: Error) =>
  streamChat.mockReturnValue({
    [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(reason) }),
  });

describe("chatStream terminal errors", () => {
  it("passes the cap refusal through verbatim, not retryable", async () => {
    failWith(new ConnectError(CAP, Code.ResourceExhausted));
    const events = [];
    for await (const e of streamChatEvents({ message: "Crete" })) events.push(e);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "error",
      userMessage: CAP,
      internalCode: "ResourceExhausted",
      retryable: false,
    });
  });

  it("still words a quota refusal through parseStreamError", () => {
    const e = terminalError(
      new ConnectError("daily free quota exhausted (plan free)", Code.ResourceExhausted),
      null,
    );
    expect(e.userMessage).toMatch(/free requests/);
  });

  it("keeps an upstream rate limit retryable", () => {
    const e = terminalError(
      new ConnectError("rate limit, retry in 5s", Code.ResourceExhausted),
      null,
    );
    expect(e.retryable).toBe(true);
    expect(e.userMessage).toMatch(/busy/);
  });
});

const frame = (init: Parameters<typeof create<typeof StreamEventSchema>>[1]) =>
  create(StreamEventSchema, init);

const collect = async (signal?: AbortSignal) => {
  const out = [];
  for await (const e of streamChatEvents({ message: "Porto" }, signal)) out.push(e);
  return out;
};

// A dropped connection is not a failed search: the server keeps generating
// after the client goes away. streamChatEvents marks errors that came from
// the transport so callers can resume instead of declaring the run failed.
describe("chatStream transport classification", () => {
  // Yields `frames`, then fails with `err` (or ends cleanly when undefined).
  const script = (frames: ReturnType<typeof frame>[], err?: Error) =>
    streamChat.mockImplementation(() =>
      (async function* () {
        for (const f of frames) yield f;
        if (err !== undefined) throw err;
      })(),
    );

  const start = frame({
    eventId: "e1",
    payload: { case: "start", value: { sessionId: "s1", cityName: "Porto" } },
  });

  it.each([
    ["Unavailable", new ConnectError("upstream connect error", Code.Unavailable)],
    ["Unknown", new ConnectError("network error", Code.Unknown)],
    ["Internal", new ConnectError("protocol error: missing EndStreamResponse", Code.Internal)],
  ])("marks a ConnectError %s mid-stream as transport", async (_name, err) => {
    script([start], err);
    const events = await collect();
    expect(events.at(-1)).toMatchObject({ kind: "error", transport: true, retryable: true });
  });

  it("marks a Canceled it did not cause as transport", async () => {
    // A proxy or the browser cancelling the request, not our AbortSignal.
    script([start], new ConnectError("stream reset", Code.Canceled));
    const events = await collect(new AbortController().signal);
    expect(events.at(-1)).toMatchObject({ kind: "error", transport: true });
  });

  // connect-es wraps a failed fetch as Code.Unknown, so a raw TypeError here is
  // almost always our own mapping code throwing. Resuming would replay into
  // the same bug; it surfaces as an ordinary error and is reported.
  it("surfaces a raw TypeError as a normal error and reports it as a mapper bug", async () => {
    vi.mocked(capture).mockClear();
    script([start], new TypeError("Cannot read properties of undefined (reading 'city')"));
    const events = await collect();
    const err = events.at(-1)!;
    expect(err).toMatchObject({ kind: "error" });
    expect((err as { transport?: boolean }).transport).toBeFalsy();
    expect(capture).toHaveBeenCalledWith("stream_mapper_error", expect.any(Object));
  });

  it("reports a stream that ends without a terminal event as a transport error", async () => {
    script([start]);
    const events = await collect();
    expect(events.map((e) => e.kind)).toEqual(["start", "error"]);
    expect(events[1]).toMatchObject({ kind: "error", transport: true });
  });

  it("does not add anything after a stream that ended on `complete`", async () => {
    script([
      start,
      frame({ eventId: "e2", payload: { case: "complete", value: { sessionId: "s1" } } }),
    ]);
    const events = await collect();
    expect(events.map((e) => e.kind)).toEqual(["start", "complete"]);
  });

  it("never marks a server-sent StreamError", async () => {
    script([
      start,
      frame({
        eventId: "e2",
        payload: {
          case: "error",
          value: { userMessage: "The model failed", internalCode: "llm_failed", retryable: true },
        },
      }),
    ]);
    const events = await collect();
    const err = events.at(-1)!;
    expect(err).toMatchObject({ kind: "error", internalCode: "llm_failed" });
    expect((err as { transport?: boolean }).transport).toBeFalsy();
  });

  it("does not treat our own abort as transport", async () => {
    const ctrl = new AbortController();
    streamChat.mockImplementation(() =>
      (async function* () {
        yield start;
        ctrl.abort();
        throw new ConnectError("operation was aborted", Code.Canceled);
      })(),
    );
    const events = await collect(ctrl.signal);
    for (const e of events) expect((e as { transport?: boolean }).transport).toBeFalsy();
  });

  it("does not mark the concurrent-search cap as transport", async () => {
    script([], new ConnectError(CAP, Code.ResourceExhausted));
    const [e] = await collect();
    expect((e as { transport?: boolean }).transport).toBeFalsy();
  });

  it("carries load_from_session on a resume's complete", () => {
    const e = mapProtoEvent(
      frame({ payload: { case: "complete", value: { sessionId: "s1", loadFromSession: true } } }),
    );
    expect(e).toMatchObject({ kind: "complete", sessionId: "s1", loadFromSession: true });
  });
});

import {
  RoutePayloadSchema,
  StreamEventType,
} from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { TripLegSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { buildRequest } from "./chatStream";

describe("multi-city events", () => {
  it("maps ROUTE", () => {
    const ev = create(StreamEventSchema, {
      eventType: StreamEventType.ROUTE,
      payload: {
        case: "route",
        value: create(RoutePayloadSchema, {
          stops: [
            { index: 0, cityName: "Lisbon", sessionId: "s0", dayNumbers: [1, 2] },
            { index: 1, cityName: "Porto", sessionId: "s1", dayNumbers: [3] },
          ],
          legs: [
            create(TripLegSchema, {
              afterDay: 2,
              fromName: "Lisbon",
              toName: "Porto",
              distanceKm: 274,
              durationMins: 194,
              mode: "train",
            }),
          ],
          outline: "Lisbon (2 days) → Porto (1 day)",
          dropped: [{ cityName: "Atlantis", reason: "we couldn't find this city" }],
          tripId: "t1",
        }),
      },
    });
    const out = mapProtoEvent(ev);
    expect(out?.kind).toBe("route");
    if (out?.kind !== "route") return;
    expect(out.route.stops.map((s) => s.cityName)).toEqual(["Lisbon", "Porto"]);
    expect(out.route.stops[1].dayNumbers).toEqual([3]);
    expect(out.route.legs[0]).toMatchObject({ afterDay: 2, mode: "train", durationMins: 194 });
    expect(out.route.dropped[0].cityName).toBe("Atlantis");
    expect(out.route.tripId).toBe("t1");
  });

  it("carries stopIndex on per-city events and keeps single-city events untagged", () => {
    const tagged = mapProtoEvent(
      create(StreamEventSchema, {
        stopIndex: 1,
        payload: { case: "progress", value: { stage: "x" } },
      }),
    );
    expect(tagged?.stopIndex).toBe(1);
    const plain = mapProtoEvent(
      create(StreamEventSchema, { payload: { case: "progress", value: { stage: "x" } } }),
    );
    expect(plain?.stopIndex).toBeUndefined();
  });

  it("sends stops and suggestOrder", () => {
    const req = buildRequest({
      message: "trip",
      stops: [{ cityName: "Lisbon", nights: 3 }, { cityName: "Porto" }],
      suggestOrder: true,
    });
    expect(req.stops.map((s) => [s.cityName, s.nights])).toEqual([
      ["Lisbon", 3],
      ["Porto", undefined],
    ]);
    expect(req.suggestOrder).toBe(true);
  });

  it("a city's error does not end the stream; a drop after it is still caught", async () => {
    const events = [
      create(StreamEventSchema, {
        eventId: "a",
        stopIndex: 1,
        payload: { case: "error", value: { userMessage: "Porto failed" } },
      }),
    ];
    streamChat.mockReturnValue({
      async *[Symbol.asyncIterator]() {
        yield* events;
      },
    });
    const out = [];
    for await (const e of streamChatEvents({ message: "trip" })) out.push(e);
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ kind: "error", transport: true, internalCode: "stream_ended" });
  });
});

describe("capabilities", () => {
  it("tells the server it renders multi-city streams", async () => {
    streamChat.mockReset();
    streamChat.mockReturnValue({ async *[Symbol.asyncIterator]() {} });
    for await (const _ of streamChatEvents({ message: "trip" })) void _;
    const opts = streamChat.mock.calls[0][1] as { headers?: Record<string, string> };
    expect(opts?.headers?.["Loci-Features"]).toContain("multi-city");
  });
});

describe("gastronomy events", () => {
  it("maps the GASTRONOMY payload onto a gastronomy event", () => {
    const ev = mapProtoEvent(
      create(StreamEventSchema, {
        eventType: StreamEventType.GASTRONOMY,
        payload: {
          case: "gastronomy",
          value: {
            sessionId: "s-1",
            gastronomy: {
              cityName: "Madeira",
              overview: "Island food.",
              dishes: [{ name: "Espetada", tags: ["beef"], places: [{ name: "Casa de Abrigo" }] }],
            },
          },
        },
      }),
    );
    expect(ev).toMatchObject({
      kind: "gastronomy",
      sessionId: "s-1",
      gastronomy: { city_name: "Madeira", dishes: [{ name: "Espetada", tags: ["beef"] }] },
    });
  });

  it("drops a gastronomy payload with nothing in it", () => {
    const ev = mapProtoEvent(
      create(StreamEventSchema, {
        eventType: StreamEventType.GASTRONOMY,
        payload: { case: "gastronomy", value: { sessionId: "s-1" } },
      }),
    );
    expect(ev).toBeNull();
  });

  it("carries gastronomy on the itinerary's city response", () => {
    const ev = mapProtoEvent(
      create(StreamEventSchema, {
        eventType: StreamEventType.ITINERARY,
        payload: {
          case: "itinerary",
          value: {
            cityResponse: {
              sessionId: "s-1",
              generalCityData: { city: "Madeira" },
              gastronomy: {
                cityName: "Madeira",
                dishes: [{ name: "Bolo do caco", places: [{ name: "A Bica" }] }],
              },
            },
          },
        },
      }),
    );
    if (ev?.kind !== "itinerary") throw new Error(`expected an itinerary event, got ${ev?.kind}`);
    expect(ev.cityResponse.gastronomy?.dishes[0].name).toBe("Bolo do caco");
  });
});

describe("trip actions", () => {
  it("maps an action_proposal payload", () => {
    const ev = mapProtoEvent(
      create(StreamEventSchema, {
        eventId: "e1",
        eventType: StreamEventType.ACTION_PROPOSAL,
        payload: {
          case: "actionProposal",
          value: { proposal: { id: "p1", tripId: "t1", summary: "Set dates" } },
        },
      }),
    );
    expect(ev).toMatchObject({ kind: "action_proposal" });
    expect(ev?.kind === "action_proposal" && ev.proposal.id).toBe("p1");
  });

  it("an empty action_proposal payload maps to nothing", () => {
    const ev = mapProtoEvent(
      create(StreamEventSchema, {
        eventType: StreamEventType.ACTION_PROPOSAL,
        payload: { case: "actionProposal", value: {} },
      }),
    );
    expect(ev).toBeNull();
  });

  it("sends trip_id only when there is one", () => {
    expect(buildRequest({ message: "x", tripId: "t1" }).tripId).toBe("t1");
    expect(buildRequest({ message: "x" }).tripId).toBeUndefined();
    expect(buildRequest({ message: "x", tripId: "" }).tripId).toBeUndefined();
  });
});

describe("accessible route events", () => {
  it("maps ACCESSIBLE_ROUTE onto one day's walks", () => {
    const out = mapProtoEvent(
      create(StreamEventSchema, {
        eventType: StreamEventType.ACCESSIBLE_ROUTE,
        stopIndex: 0,
        payload: {
          case: "accessibleRoute",
          value: {
            day: 2,
            totalWalkMinutes: 25,
            warnings: ["Day 2 is over your daily limit."],
            legs: [
              {
                fromPoiId: "a",
                toPoiId: "b",
                distanceM: 1200,
                durationMin: 25,
                ascentM: 30,
                routed: false,
                suggestMode: "taxi",
                notes: [
                  {
                    text: "Steep climb",
                    severity: AccessibilityNoteSeverity.CAUTION,
                    source: AccessibilityNoteSource.ROUTED,
                  },
                ],
              },
            ],
          },
        },
      }),
    );
    expect(out).toMatchObject({
      kind: "accessible_route",
      stopIndex: 0,
      route: {
        day: 2,
        total_walk_minutes: 25,
        warnings: ["Day 2 is over your daily limit."],
        legs: [
          {
            from_ref: "a",
            to_ref: "b",
            routed: false,
            suggest_mode: "taxi",
            notes: [{ text: "Steep climb", severity: "caution", source: "routed" }],
          },
        ],
      },
    });
  });
});

describe("buildRequest", () => {
  it("every chat request carries the device zone", () =>
    expect(buildRequest({ message: "m" }).timezone).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ));
});
