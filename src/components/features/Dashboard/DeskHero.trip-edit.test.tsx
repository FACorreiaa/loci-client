// @vitest-environment happy-dom
//
// The dashboard box and AI trip edits: a handled turn stays under the box in
// its panel, a search still goes to its results, and what Search instead, a
// pick and Try again send.
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { streamChat, applyTripEdit, navigate } = vi.hoisted(() => ({
  streamChat: vi.fn(),
  applyTripEdit: vi.fn(),
  navigate: vi.fn(),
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
vi.mock("@solidjs/router", () => ({ useNavigate: () => navigate }));
const where = vi.hoisted(() => ({
  live: null as { latitude: number; longitude: number } | null,
  user: null as { latitude: number; longitude: number } | null,
}));
vi.mock("~/contexts/LocationContext", () => ({
  useUserLocation: () => ({ userLocation: () => where.user, liveFix: () => where.live }),
}));
vi.mock("~/lib/api/profiles", () => ({
  useDefaultSearchProfile: () => ({ data: { id: "profile-1" } }),
  useSearchProfiles: () => ({ data: [] }),
}));
vi.mock("~/lib/api/llm", () => ({
  detectDomain: () => "general",
  mapAiCityResponse: () => undefined,
  mapGeneralCityData: () => undefined,
  mapPoi: (p: unknown) => p,
  getRunStatuses: async () => [],
}));
vi.mock("~/lib/api/hereBrief", () => ({
  placeLabel: () => undefined,
  settledBrief: () => undefined,
  useHereBrief: () => ({}),
}));
vi.mock("~/lib/trips/apply-trip-edit", () => ({ applyTripEdit }));
vi.mock("./ProfileQuickSelect", () => ({ default: () => null }));
vi.mock("~/components/modals/QuickSettingsModal", () => ({ default: () => null }));
vi.mock("~/components/ui/DictationButton", () => ({
  default: () => null,
  DictationHint: () => null,
  appendTranscript: (cur: string, text: string) => `${cur} ${text}`,
}));
// The panel's own test draws the cards; here it only shows what it was given.
vi.mock("~/components/chat/LazyTripCards", () => ({
  TripTurnPanel: (props: any) => (
    <div data-testid="trip-turn-panel">
      <Show when={props.turn.edit}>
        <button
          type="button"
          data-testid="trip-edit-search"
          onClick={() => props.onSearchInstead()}
        />
      </Show>
      <Show when={props.turn.pick}>
        {(pick: () => any) => (
          <For each={pick().candidates}>
            {(c: any) => (
              <button
                type="button"
                data-testid="trip-pick-row"
                data-picked={String(pick().pickedTripId ?? "")}
                onClick={() => props.onPick(c.tripId)}
              />
            )}
          </For>
        )}
      </Show>
      <Show when={props.turn.notice}>
        <button type="button" data-testid="trip-notice-retry" onClick={() => props.onRetry()} />
      </Show>
    </div>
  ),
}));

import { For, Show, flush as flushWrites } from "solid-js";
import { render } from "@solidjs/web";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  ChatIntent,
  ClientCapability,
  StreamEventSchema,
  type ChatRequest,
  type StreamEvent,
} from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { reconnectPolicy, reconnectPolicyDefaults } from "~/lib/streaming/reconnect";
import DeskHero from "./DeskHero";

const flush = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  flushWrites();
};

type EventInit = MessageInitShape<typeof StreamEventSchema>;
const editEv: EventInit = {
  eventId: "e1",
  message: "Added a cafe to day 2.",
  payload: { case: "tripEdit", value: { tripId: "t1", priorVersion: 3n, appliedVersion: 4n } },
};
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
const startEv: EventInit = {
  eventId: "e0",
  payload: { case: "start", value: { sessionId: "s1", cityName: "Lisbon" } },
};
const completeEv: EventInit = { eventId: "e-end", payload: { case: "complete", value: {} } };

/** A stream of these events; it ends without a terminal event (a drop) if none is given. */
const stream = (...events: EventInit[]) =>
  (async function* () {
    for (const e of events) yield create(StreamEventSchema, e);
  })();
const throwing = (err: unknown) =>
  // oxlint-disable-next-line require-yield -- a stream that fails before its first event
  (async function* () {
    throw err;
  })();
/** Answers each StreamChat call with the next scripted stream, the last one again after that. */
const script = (...answers: (() => AsyncIterable<StreamEvent>)[]) => {
  let n = 0;
  streamChat.mockImplementation(() => answers[Math.min(n++, answers.length - 1)]());
};
const request = (i: number) => streamChat.mock.calls[i][0] as ChatRequest;
const sentRequest = () => request(0);

let host: HTMLElement;
let dispose: (() => void) | undefined;
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const alert = () => host.querySelector('[role="alert"]');

const mount = () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(() => <DeskHero />, host);
  flushWrites();
};

const say = async (text: string) => {
  const box = host.querySelector("textarea")!;
  box.value = text;
  box.dispatchEvent(new Event("input", { bubbles: true }));
  // The send reads the box back from its signal.
  flushWrites();
  host.querySelector<HTMLButtonElement>("button.loci-hero__cta")!.click();
  await flush();
};
const tap = async (id: string) => {
  q(id)!.click();
  await flush();
};

beforeEach(() => {
  reconnectPolicy.backoffMs = [0, 0, 0];
  reconnectPolicy.editRetryMs = [0, 0, 0];
  sessionStorage.clear();
  mount();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  streamChat.mockReset();
  applyTripEdit.mockReset();
  navigate.mockReset();
  where.live = null;
  where.user = null;
  reconnectPolicy.backoffMs = [...reconnectPolicyDefaults.backoffMs];
  reconnectPolicy.editRetryMs = [...reconnectPolicyDefaults.editRetryMs];
});

describe("the dashboard box and AI trip edits", () => {
  it("sends no userLocation without a real position", async () => {
    script(() => stream(completeEv));
    await say("a day in Porto");
    expect(sentRequest().userLocation).toBeUndefined();
  });

  it("prefers the live fix over the position read at load", async () => {
    where.live = { latitude: 38.71, longitude: -9.14 };
    where.user = { latitude: 41.1, longitude: -8.6 };
    script(() => stream(completeEv));
    await say("a day in Porto");
    expect(sentRequest().userLocation).toMatchObject({ latitude: 38.71, longitude: -9.14 });
  });

  it("a handled turn shows the panel and does not navigate", async () => {
    script(() => stream(editEv, completeEv));
    await say("add a cafe to day 2 of my Lisbon trip");
    expect(sentRequest().capabilities).toEqual([ClientCapability.TRIP_EDIT]);
    expect(sentRequest().requestId).not.toBe("");
    expect(q("trip-turn-panel")).not.toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(applyTripEdit).toHaveBeenCalledTimes(1);
    expect(applyTripEdit.mock.calls[0][1]).toMatchObject({ key: sentRequest().requestId });
  });

  it("a handled turn empties the box, so Enter again spends nothing", async () => {
    script(() => stream(editEv, completeEv));
    await say("add a cafe to day 2 of my Lisbon trip");
    const box = host.querySelector("textarea")!;
    expect(box.value).toBe("");
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flush();
    expect(streamChat).toHaveBeenCalledTimes(1);
  });

  it("a turn that ends on a dropped notice keeps the words in the box", async () => {
    script(() => stream());
    await say("3 days in Lisbon");
    expect(q("trip-notice-retry")).not.toBeNull();
    expect(host.querySelector("textarea")!.value).toBe("3 days in Lisbon");
  });

  it("an ordinary error keeps the words in the box", async () => {
    script(() => throwing(new ConnectError("bad request", Code.InvalidArgument)));
    await say("3 days in Lisbon");
    expect(alert()).not.toBeNull();
    expect(q("trip-turn-panel")).toBeNull();
    expect(host.querySelector("textarea")!.value).toBe("3 days in Lisbon");
  });

  it("words typed while a handled turn runs are kept", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    script(() =>
      (async function* () {
        yield create(StreamEventSchema, editEv);
        await gate;
        yield create(StreamEventSchema, completeEv);
      })(),
    );
    await say("add a cafe to day 2");
    const box = host.querySelector("textarea")!;
    box.value = "and a museum on day 3";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    flushWrites();
    release();
    await flush();
    expect(box.value).toBe("and a museum on day 3");
  });

  it("a search still navigates on start", async () => {
    script(() => stream(startEv, completeEv));
    await say("3 days in Lisbon");
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.mock.calls[0][0]).toContain("s1");
    expect(q("trip-turn-panel")).toBeNull();
    expect(alert()).toBeNull();
  });

  it("Try again sends the same request id", async () => {
    script(
      () => stream(),
      () => stream(editEv, completeEv),
    );
    await say("add a cafe to day 2");
    expect(q("trip-notice-retry")).not.toBeNull();
    // The notice is the whole answer: no error line of the box's own.
    expect(alert()).toBeNull();
    await tap("trip-notice-retry");
    expect(streamChat).toHaveBeenCalledTimes(2);
    expect(request(1).requestId).toBe(request(0).requestId);
    expect(request(1).message).toBe("add a cafe to day 2");
    expect(q("trip-notice-retry")).toBeNull();
    expect(q("trip-edit-search")).not.toBeNull();
  });

  it("the same words typed again after a drop reuse its id; other words get a new one", async () => {
    script(
      () => stream(),
      () => stream(editEv, completeEv),
      () => stream(completeEv),
    );
    await say("add a cafe to day 2");
    await say("add a cafe to day 2");
    expect(request(1).requestId).toBe(request(0).requestId);
    await say("add a cafe to day 2");
    expect(request(2).requestId).not.toBe(request(0).requestId);
  });

  it("a pick goes out under its own new request id, with the trip", async () => {
    script(
      () => stream(pickEv, completeEv),
      () => stream(editEv, completeEv),
    );
    await say("add a cafe to my trip");
    await tap("trip-pick-row");
    expect(request(1).tripId).toBe("t1");
    expect(request(1).requestId).not.toBe(request(0).requestId);
    expect(request(1).message).toBe("add a cafe to my trip");
    expect(q("trip-pick-row")!.dataset.picked).toBe("t1");
  });

  // Review Focus 5
  it("a pick on a trip that is gone shows the error once and opens the rows again", async () => {
    script(
      () => stream(pickEv, completeEv),
      () => throwing(new ConnectError("trip not found", Code.NotFound)),
    );
    await say("add a cafe to my trip");
    await tap("trip-pick-row");
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(q("trip-pick-row")!.dataset.picked).toBe("");
  });

  it("the edit limit is the panel's notice, not the box's error", async () => {
    script(() =>
      throwing(
        new ConnectError(
          "You've used today's 20 AI edits.",
          Code.ResourceExhausted,
          new Headers({ "x-loci-quota-reason": "edit_daily_limit" }),
        ),
      ),
    );
    await say("add a cafe to day 2");
    expect(q("trip-turn-panel")).not.toBeNull();
    expect(alert()).toBeNull();
  });

  it("Search instead is a search with no trip, under a new id", async () => {
    script(
      () => stream(editEv, completeEv),
      () => stream(startEv, completeEv),
    );
    await say("add a cafe to my Lisbon trip");
    await tap("trip-edit-search");
    expect(request(1)).toMatchObject({
      intent: ChatIntent.SEARCH,
      message: "add a cafe to my Lisbon trip",
    });
    expect(request(1).tripId).toBeFalsy();
    expect(request(1).requestId).not.toBe(request(0).requestId);
    // Like any search from this box (accepted: the card is not seen here).
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("Try again on a dropped Search instead is still a search", async () => {
    script(
      () => stream(editEv, completeEv),
      () => stream(),
      () => stream(completeEv),
    );
    await say("add a cafe to my Lisbon trip");
    await tap("trip-edit-search");
    // The edit card answered the last request, not this one: the drop is a notice.
    await tap("trip-notice-retry");
    expect(request(2)).toMatchObject({
      intent: ChatIntent.SEARCH,
      requestId: request(1).requestId,
    });
    expect(request(2).tripId).toBeFalsy();
  });
});
