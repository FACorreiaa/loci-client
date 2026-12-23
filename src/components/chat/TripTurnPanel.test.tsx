// @vitest-environment happy-dom
//
// The panel under a search box: the trip turn's edit, pick and notice cards,
// then its proposals, wired to what the box sends next.
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("~/lib/trips/apply-trip-edit", () => ({
  undoStatus: () => "idle",
  undoTripEdit: vi.fn(async () => {}),
}));
vi.mock("@tanstack/solid-query", async (original) => ({
  ...(await original<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));
// The real cards, without their lazy wrappers, so a test reads the panel at
// once. The bound card reads its trip through a query; that is its own test's
// business.
vi.mock("./LazyTripCards", async () => ({
  TripEditCard: (await import("./TripEditCard")).default,
  TripPickCard: (await import("./TripPickCard")).default,
  TripNotice: (await import("./TripNotice")).default,
  BoundTripActionCard: (props: any) => (
    <div data-testid="bound-trip-action">
      <button type="button" data-testid="dismiss" onClick={() => props.onDismissed()} />
    </div>
  ),
}));

import { createComponent, createSignal, flush } from "solid-js";
import { render } from "@solidjs/web";
import { create } from "@bufbuild/protobuf";
import {
  ActionProposalSchema,
  TripCandidateSchema,
  TripEditPayloadSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import type { TripTurn } from "~/lib/chat/trip-turn";
import { toTripEditView } from "~/lib/trips/trip-edit";
import TripTurnPanel from "./TripTurnPanel";

const empty: TripTurn = {
  requestId: "r1",
  text: "add a cafe",
  sawSearch: false,
  done: false,
  proposals: [],
  searchedInstead: false,
};
const edit = toTripEditView(
  create(TripEditPayloadSchema, { tripId: "t1", priorVersion: 3n, appliedVersion: 4n }),
  "Added a cafe to day 2.",
  "r1",
);
const editTurn: TripTurn = { ...empty, edit, done: true };
const pickTurn: TripTurn = {
  ...empty,
  done: true,
  pick: {
    title: "Which trip do you mean?",
    candidates: [
      create(TripCandidateSchema, { tripId: "t1", title: "Lisbon", dayCount: 3 }),
      create(TripCandidateSchema, { tripId: "t2", title: "Porto", dayCount: 1 }),
    ],
  },
};
const droppedTurn: TripTurn = { ...empty, notice: { kind: "dropped", message: "" } };
const limitTurn: TripTurn = { ...empty, notice: { kind: "edit_limit", message: "" } };
const proposal = (id: string) =>
  create(ActionProposalSchema, { id, tripId: "t1", summary: "Set the dates." });
const mixedTurn: TripTurn = { ...editTurn, proposals: [proposal("p1"), proposal("p2")] };

let host: HTMLElement | undefined;
let dispose: (() => void) | undefined;
const onSearchInstead = vi.fn();
const onPick = vi.fn();
const onRetry = vi.fn();
const [turn, setTurn] = createSignal<TripTurn>(empty);

const mount = (over: { turn: TripTurn }) => {
  setTurn(over.turn);
  flush();
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(
    () =>
      createComponent(TripTurnPanel, {
        get turn() {
          return turn();
        },
        onSearchInstead,
        onPick,
        onRetry,
      }),
    host,
  );
  flush();
};
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host!.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const rows = () => all("trip-pick-row");
const text = () => host!.textContent ?? "";

beforeEach(() => {
  onSearchInstead.mockReset();
  onPick.mockReset();
  onRetry.mockReset();
  // The host takes each tap.
  onSearchInstead.mockReturnValue(true);
  onPick.mockReturnValue(true);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host?.remove();
  host = undefined;
});

describe("TripTurnPanel", () => {
  // Review Focus 2
  it("Search instead fires once", () => {
    mount({ turn: editTurn });
    expect(q("trip-turn-panel")).not.toBeNull();
    q("trip-edit-search")!.click();
    q("trip-edit-search")?.click();
    expect(onSearchInstead).toHaveBeenCalledTimes(1);
  });

  it("a Search instead the host refuses can be tapped again", () => {
    mount({ turn: { ...editTurn, notice: { kind: "edit_limit", message: "" } } });
    // The host still has a request open (a re-send's wait, say).
    onSearchInstead.mockReturnValueOnce(false);
    q("trip-edit-search")!.click();
    q("trip-notice-search")!.click();
    expect(onSearchInstead).toHaveBeenCalledTimes(2);
    q("trip-edit-search")?.click();
    expect(onSearchInstead).toHaveBeenCalledTimes(2);
  });

  it("a pick the host refuses can be made again", () => {
    mount({ turn: pickTurn });
    onPick.mockReturnValueOnce(false);
    rows()[0].click();
    rows()[1].click();
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenLastCalledWith("t2");
    rows()[0].click();
    expect(onPick).toHaveBeenCalledTimes(2);
  });

  it("Search instead on the edit card and on the notice is one search", () => {
    mount({ turn: { ...editTurn, notice: { kind: "edit_limit", message: "" } } });
    q("trip-edit-search")!.click();
    q("trip-notice-search")?.click();
    expect(onSearchInstead).toHaveBeenCalledTimes(1);
  });

  it("a Searched instead turn shows it on its card and sends nothing", () => {
    mount({ turn: { ...editTurn, searchedInstead: true } });
    expect(q("trip-edit-search")).toBeNull();
    expect(text()).toContain("Searched instead");
    expect(text()).toContain("Your trip keeps this change. Undo it if you didn't want it.");
  });

  it("draws the pick card and passes the pick on", () => {
    mount({ turn: pickTurn });
    rows()[0].click();
    expect(text()).toContain("Which trip do you mean?");
    expect(onPick).toHaveBeenCalledWith("t1");
  });

  // Review Focus 5
  it("a pick that failed can be made again", () => {
    mount({ turn: pickTurn });
    rows()[0].click();
    rows()[1].click();
    expect(onPick).toHaveBeenCalledTimes(1);
    setTurn({ ...pickTurn, pick: { ...pickTurn.pick!, pickedTripId: "t1" } });
    flush();
    expect(rows().every((r) => (r as HTMLButtonElement).disabled)).toBe(true);
    setTurn(pickTurn);
    flush();
    rows()[1].click();
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenLastCalledWith("t2");
  });

  it("draws the notice and passes Try again on", () => {
    mount({ turn: droppedTurn });
    q("trip-notice-retry")!.click();
    expect(text()).toContain("The connection dropped before Lugarly answered. Try again.");
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("the edit limit's notice offers Search instead, and no plans link", () => {
    mount({ turn: limitTurn });
    expect(document.querySelector('a[href="/pricing"]')).toBeNull();
    q("trip-notice-search")!.click();
    expect(onSearchInstead).toHaveBeenCalledTimes(1);
  });

  it("says when a turn was already handled", () => {
    mount({ turn: { ...empty, done: true } });
    expect(text()).toContain("That's already been handled.");
  });

  it("puts proposals under their line, after the edit card", () => {
    mount({ turn: mixedTurn });
    expect(text().indexOf("Trip updated")).toBeLessThan(
      text().indexOf("Here's what I can change on your trip"),
    );
    expect(text()).toContain("Here's what I can change on your trip — confirm the ones you want.");
    expect(q("bound-trip-action")).not.toBeNull();
    expect(text()).not.toContain("That's already been handled.");
  });

  it("a dismissed proposal leaves the panel; the last one takes its line with it", () => {
    mount({ turn: { ...empty, done: true, proposals: [proposal("p1"), proposal("p2")] } });
    expect(all("bound-trip-action")).toHaveLength(2);
    all("dismiss")[0].click();
    flush();
    expect(all("bound-trip-action")).toHaveLength(1);
    all("dismiss")[0].click();
    flush();
    expect(all("bound-trip-action")).toHaveLength(0);
    expect(text()).not.toContain("Here's what I can change on your trip");
    expect(text()).not.toContain("That's already been handled.");
  });
});
