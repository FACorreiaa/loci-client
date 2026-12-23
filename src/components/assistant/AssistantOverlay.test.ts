// @vitest-environment happy-dom
// `settle` applies queued reactive writes: each simulated event below is its
// own turn for a real user, so its writes must land before the next one fires.
import { flush as settle } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
vi.mock("@/lib/api", () => ({ chatService: {} }));
vi.mock("~/lib/connect-transport", () => ({ transport: {} }));
vi.mock("~/lib/trips/apply-trip-edit", async (orig) => ({
  ...(await orig<typeof import("~/lib/trips/apply-trip-edit")>()),
  applyTripEdit: vi.fn(),
}));
import { createComponent } from "solid-js";
import { render } from "@solidjs/web";
import { create } from "@bufbuild/protobuf";
import {
  AssistantEventSchema,
  DoneReason,
  PlaceActionKind,
  type AssistantEvent,
} from "@buf/loci_loci-proto.bufbuild_es/loci/assistant/assistant_pb.js";
import { Code, ConnectError } from "@connectrpc/connect";
import type { AssistantApi, AskParams } from "~/lib/api/assistant";
import { applyTripEdit } from "~/lib/trips/apply-trip-edit";
import AssistantOverlay, { type AssistantOverlayProps } from "./AssistantOverlay";

const flush = () => new Promise((r) => setTimeout(r, 0));
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
});

const event = (value: AssistantEvent["event"]) => create(AssistantEventSchema, { event: value });
const text = (t: string) => event({ case: "textDelta", value: { text: t } as never });
const done = () =>
  event({ case: "done", value: { conversationId: "c1", reason: DoneReason.COMPLETE } as never });
const place = event({
  case: "proposal",
  value: {
    kind: {
      case: "place",
      value: {
        id: "card-1",
        kind: PlaceActionKind.SAVE_FAVORITE,
        poiId: "poi-1",
        poiName: "Belém Tower",
        summary: "Save Belém Tower to your favourites",
      },
    },
    awaitsOwner: false,
  } as never,
});
const edited = event({
  case: "tripEdited",
  value: {
    tripId: "t1",
    priorVersion: 3n,
    appliedVersion: 4n,
    summary: "Added LX Factory to day 2.",
  } as never,
});
const handoff = event({
  case: "handoff",
  value: { query: "3 days in Porto", city: "Porto" } as never,
});

async function* play(...events: AssistantEvent[]) {
  yield* events;
}

function mount(
  events: AssistantEvent[] | (() => AsyncIterable<AssistantEvent>),
  over: Partial<AssistantOverlayProps> = {},
) {
  const calls: AskParams[] = [];
  const api: AssistantApi = {
    ask(params) {
      calls.push(params);
      return typeof events === "function" ? events() : play(...events);
    },
    confirm: vi.fn(async () => ({ confirmation: "Saved Belém Tower to your favourites." })),
    dismiss: vi.fn(async () => {}),
  };
  const speech = { say: vi.fn(), stop: vi.fn(), unlock: vi.fn() };
  const onClose = vi.fn();
  const onHandoff = vi.fn();
  const root = document.createElement("div");
  document.body.appendChild(root);
  dispose = render(
    () =>
      createComponent(AssistantOverlay, {
        openedBy: "keyboard",
        path: () => "/trips/11111111-1111-4111-8111-111111111111",
        coordinates: () => null,
        onClose,
        onHandoff,
        api,
        speech,
        ...over,
      }),
    root,
  );
  return { api, calls, speech, onClose, onHandoff };
}

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- typed selector helper, same shape as querySelector<T>
const byTest = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`);

function typeAndSend(question: string) {
  const input = byTest<HTMLTextAreaElement>("assistant-input")!;
  input.value = question;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  settle();
  byTest("assistant-send")!.click();
  settle();
}

describe("AssistantOverlay", () => {
  it("is a dialog, and takes the caret when opened from the keyboard", () => {
    mount([]);
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(byTest("assistant-input"));
  });

  it("does not raise the keyboard for someone who held the button", () => {
    mount([], { openedBy: "hold" });
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"]'));
  });

  it("sends what is on screen with the question, and shows the answer", async () => {
    const { calls, speech } = mount([text("It's "), text("in May."), done()]);
    typeAndSend("when is my trip?");
    await flush();

    expect(calls[0].text).toBe("when is my trip?");
    expect(calls[0].voice).toBe(false);
    expect(calls[0].screen.screen).toBe("trip_detail");
    expect(calls[0].latitude).toBeUndefined();
    expect(byTest("assistant-reply")?.textContent).toBe("It's in May.");
    expect(speech.say).not.toHaveBeenCalled();
  });

  it("shows the answer as text, never as markup", async () => {
    mount([text('<img src=x onerror="alert(1)"> [a](https://evil.test)'), done()]);
    typeAndSend("hi");
    await flush();
    const reply = byTest("assistant-reply")!;
    expect(reply.querySelector("img")).toBeNull();
    expect(reply.querySelector("a")).toBeNull();
  });

  it("writes nothing until the card is confirmed, then says what happened", async () => {
    const { api } = mount([place, done()]);
    typeAndSend("save it");
    await flush();
    expect(api.confirm).not.toHaveBeenCalled();

    byTest("assistant-place-confirm")!.click();
    settle();
    await flush();
    expect(api.confirm).toHaveBeenCalledWith("card-1");
    expect(byTest("assistant-place")).toBeNull();
    expect(document.body.textContent).toContain("Saved Belém Tower to your favourites.");
  });

  it("keeps a card that failed, with the reason, so it can be tried again", async () => {
    const { api } = mount([place, done()]);
    vi.mocked(api.confirm).mockRejectedValueOnce(new ConnectError("no", Code.Internal));
    typeAndSend("save it");
    await flush();

    byTest("assistant-place-confirm")!.click();
    settle();
    await flush();
    expect(byTest("assistant-place")?.querySelector('[role="alert"]')).not.toBeNull();
    expect(byTest<HTMLButtonElement>("assistant-place-confirm")!.disabled).toBe(false);
  });

  it("takes a card away when it is turned down", async () => {
    const { api } = mount([place, done()]);
    typeAndSend("save it");
    await flush();

    byTest("assistant-place-dismiss")!.click();
    settle();
    await flush();
    expect(api.dismiss).toHaveBeenCalledWith("card-1");
    expect(byTest("assistant-place")).toBeNull();
  });

  it("starts nothing in the planner until the offer is tapped", async () => {
    const { onHandoff } = mount([handoff, done()]);
    typeAndSend("plan porto");
    await flush();
    expect(onHandoff).not.toHaveBeenCalled();

    byTest("assistant-handoff-start")!.click();
    settle();
    expect(onHandoff).toHaveBeenCalledWith("3 days in Porto", "Porto");
  });

  it("points at the chat when it is switched off", async () => {
    mount(() =>
      // oxlint-disable-next-line require-yield
      (async function* () {
        throw new ConnectError("off", Code.Unimplemented);
      })(),
    );
    typeAndSend("hi");
    await flush();
    expect(document.querySelector('a[href="/chat"]')).not.toBeNull();
  });

  it("closes on Escape and stops talking when it goes", () => {
    const { onClose, speech } = mount([]);
    document
      .querySelector('[role="dialog"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    settle();
    expect(onClose).toHaveBeenCalled();

    dispose?.();
    dispose = undefined;
    expect(speech.stop).toHaveBeenCalled();
  });

  it("stops an answer that is still arriving when it closes", async () => {
    const speech = { say: vi.fn(), stop: vi.fn(), unlock: vi.fn() };
    let signal: AbortSignal | undefined;
    const api: AssistantApi = {
      ask(_params, sig) {
        signal = sig;
        return (async function* () {
          yield text("Porto is");
          await new Promise(() => {});
        })();
      },
      confirm: vi.fn(),
      dismiss: vi.fn(),
    };
    mount([], { api, speech });
    typeAndSend("tell me about Porto");
    await flush();
    settle();
    expect(signal?.aborted).toBe(false);

    dispose?.();
    dispose = undefined;
    expect(signal?.aborted).toBe(true);
  });

  it("gives focus back to what opened it", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    mount([]);
    expect(document.activeElement).not.toBe(opener);
    dispose?.();
    dispose = undefined;
    expect(document.activeElement).toBe(opener);
  });

  it("draws the edit card with Undo and no Search instead", async () => {
    mount([edited, done()]);
    typeAndSend("add LX Factory");
    // The card is its own lazy chunk.
    await vi.waitFor(() => expect(byTest("trip-edit")).not.toBeNull());
    expect(byTest("trip-edit-undo")).not.toBeNull();
    expect(byTest("trip-edit-search")).toBeNull();
  });

  it("applies a streamed edit to the cache once", async () => {
    vi.mocked(applyTripEdit).mockClear();
    mount([edited, done()]);
    typeAndSend("add LX Factory");
    await flush();
    expect(applyTripEdit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(applyTripEdit).mock.calls[0][1].key).toBe("t1:4");
  });

  it("a re-plan limit on confirm stays on the card", async () => {
    const regen = event({
      case: "proposal",
      value: {
        kind: {
          case: "trip",
          value: {
            id: "p6",
            tripId: "t1",
            summary: "Re-plan day 2 around the museums.",
            action: { kind: { case: "regenerateDays", value: {} } },
          },
        },
        awaitsOwner: false,
      } as never,
    });
    const { api } = mount([regen, done()]);
    api.confirm = vi.fn(async () => {
      throw new ConnectError(
        "You've used today's 3 AI re-plans. Try again tomorrow.",
        Code.ResourceExhausted,
        new Headers({ "x-loci-quota-reason": "replan_daily_limit" }),
      );
    });
    typeAndSend("re-plan day 2");
    await flush();
    byTest("trip-action-confirm")!.click();
    await flush();
    expect(document.querySelector('a[href="/pricing"]')).toBeNull();
    expect(byTest("trip-action-error")!.textContent).toContain("AI re-plans");
  });
});
