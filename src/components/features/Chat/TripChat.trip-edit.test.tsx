// @vitest-environment happy-dom
//
// The trip chat on a trip's page: AI trip edits reach the page only for its
// own trip, the cards are drawn in the thread, and the empty state promises
// nothing the server may not do.
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const h = vi.hoisted(() => ({
  opts: undefined as any,
  chatInterfaceProps: undefined as any,
  messages: [] as any[],
  chat: {} as Record<string, any>,
}));

vi.mock("~/lib/hooks/useChat", () => ({
  useChat: (opts: unknown) => {
    h.opts = opts;
    return h.chat;
  },
}));
vi.mock("~/components/ui/ChatInterface", () => ({
  default: (props: any) => {
    h.chatInterfaceProps = props;
    return (
      <div>
        <For each={props.chatHistory}>{(m: any) => (m.card ? m.card() : <p>{m.content}</p>)}</For>
      </div>
    );
  },
}));
vi.mock("~/components/chat/LazyTripCards", () => ({
  TripEditCard: (props: any) => (
    <div data-testid="trip-edit" data-searched={String(!!props.searchedInstead)} />
  ),
  TripPickCard: (props: any) => (
    <button type="button" data-testid="trip-pick-row" onClick={() => props.onPick("t9")} />
  ),
  TripNotice: (props: any) => (
    <button type="button" data-testid="trip-notice-retry" onClick={() => props.onRetry?.()} />
  ),
  BoundTripActionCard: () => <div data-testid="bound-trip-action" />,
}));
vi.mock("~/components/chat/TripActionCard", () => ({
  default: () => <div data-testid="trip-action" />,
}));
vi.mock("~/components/chat/LazyHotelComparisonCard", () => ({ default: () => null }));
vi.mock("@solidjs/router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("~/lib/assistant/open-state", () => ({ sendToPlanner: vi.fn() }));

import { render } from "@solidjs/web";
import { For, flush } from "solid-js";
import TripChat from "./TripChat";

let host: HTMLElement;
let dispose: (() => void) | undefined;
const onTripChanged = vi.fn();
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

const mount = () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(
    () => <TripChat trip={{ id: "page-trip", version: 3n }} onTripChanged={onTripChanged} />,
    host,
  );
  flush();
};

beforeEach(() => {
  h.messages = [];
  h.chat = {
    messages: () => h.messages,
    currentMessage: () => "",
    setCurrentMessage: vi.fn(),
    isLoading: () => false,
    streamProgress: () => "",
    sendMessage: vi.fn(),
    searchInstead: vi.fn(),
    pickTrip: vi.fn(),
    retry: vi.fn(),
    applyTripAction: vi.fn(),
    dismissTripAction: vi.fn(),
    settleHotelReport: vi.fn(),
  };
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  onTripChanged.mockReset();
});

describe("the trip chat and AI trip edits", () => {
  it("hands the page its own trip's edit, and no other trip's", () => {
    mount();
    h.opts.onTripEdited({ id: "page-trip" });
    h.opts.onTripEdited({ id: "other" });
    expect(onTripChanged).toHaveBeenCalledTimes(1);
    expect(onTripChanged).toHaveBeenCalledWith(
      expect.objectContaining({ id: "page-trip" }),
      "trip_edit",
    );
  });

  it("draws a proposal for another trip with the bound card", () => {
    h.messages = [
      {
        id: "a1",
        type: "trip-action",
        content: "",
        timestamp: new Date(),
        tripAction: { id: "p1", tripId: "other" },
      },
    ];
    mount();
    expect(q("bound-trip-action")).not.toBeNull();
    expect(q("trip-action")).toBeNull();
  });

  it("draws a proposal for the page's trip with the page's card", () => {
    h.messages = [
      {
        id: "a1",
        type: "trip-action",
        content: "",
        timestamp: new Date(),
        tripAction: { id: "p1", tripId: "page-trip" },
      },
    ];
    mount();
    expect(q("trip-action")).not.toBeNull();
    expect(q("bound-trip-action")).toBeNull();
  });

  it("draws the edit, pick and notice cards, wired to the chat", () => {
    h.messages = [
      {
        id: "trip-edit-r1",
        type: "trip-edit",
        content: "",
        timestamp: new Date(),
        tripEdit: { key: "r1" },
        searchedInstead: true,
      },
      {
        id: "trip-pick-r2",
        type: "trip-pick",
        content: "",
        timestamp: new Date(),
        tripPick: { title: "Which trip?", candidates: [] },
      },
      {
        id: "trip-notice-r3",
        type: "notice",
        content: "",
        timestamp: new Date(),
        notice: { kind: "dropped", message: "" },
      },
    ];
    mount();
    expect(q("trip-edit")!.dataset.searched).toBe("true");
    q("trip-pick-row")!.click();
    expect(h.chat.pickTrip).toHaveBeenCalledWith("trip-pick-r2", "t9");
    q("trip-notice-retry")!.click();
    expect(h.chat.retry).toHaveBeenCalledWith("trip-notice-r3");
  });

  it("promises nothing about confirming", () => {
    mount();
    expect(h.chatInterfaceProps.emptyStateSubtitle).toBe("Say what to add, move or drop.");
  });
});
