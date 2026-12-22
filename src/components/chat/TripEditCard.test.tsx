// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// `status` is a signal the mocked undoStatus reads, so a test can move the card
// through Undo's states without a server.
vi.mock("~/lib/trips/apply-trip-edit", async () => {
  const { createSignal } = await import("solid-js");
  const [status, setStatus] = createSignal("idle");
  return { undoStatus: () => status(), undoTripEdit: vi.fn(async () => {}), setStatus };
});

import { createComponent, flush } from "solid-js";
import { render } from "@solidjs/web";
import * as applyTripEdit from "~/lib/trips/apply-trip-edit";
import type { UndoStatus } from "~/lib/trips/apply-trip-edit";
import { EDIT_FAILED_MESSAGE, type TripEditView } from "~/lib/trips/trip-edit";
import { FIX_COPY } from "~/lib/fixday/copy";
import TripEditCard, { type TripEditCardProps } from "./TripEditCard";

const setStatus = (applyTripEdit as unknown as { setStatus: (s: UndoStatus) => void }).setStatus;

const applied: TripEditView = {
  key: "r1",
  tripId: "t1",
  tripTitle: "Lisbon · 3 days",
  state: "applied",
  summary: "Added Time Out Market to day 1.",
  added: [{ id: "s1", name: "Time Out Market", dayNumber: 1 }],
  changed: [{ id: "s2", name: "Belém Tower", dayNumber: 2 }],
  unresolved: [],
  awaitsOwner: false,
  priorVersion: 3n,
  appliedVersion: 4n,
  canUndo: true,
  fix: false,
  changes: [],
};
const unresolved = [{ query: "Pasteis de Belem", cityName: "Lisbon", dayNumber: 2 }];
const notFound: TripEditView = {
  ...applied,
  state: "not_found",
  summary: "",
  added: [],
  changed: [],
  unresolved,
  appliedVersion: 3n,
  canUndo: false,
};
const unchanged: TripEditView = {
  ...applied,
  state: "unchanged",
  summary: "Time Out Market is already on the trip.",
  added: [],
  changed: [],
  appliedVersion: 3n,
  canUndo: false,
};
const failed: TripEditView = {
  ...unchanged,
  state: "failed",
  summary: EDIT_FAILED_MESSAGE,
  tripTitle: undefined,
};

let host: HTMLElement | undefined;
let dispose: (() => void) | undefined;
const mount = (props: TripEditCardProps) => {
  dispose?.();
  host?.remove();
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(() => createComponent(TripEditCard, props), host);
};
const text = () => host!.textContent ?? "";
const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const buttonOrder = () =>
  [...host!.querySelectorAll<HTMLElement>("[data-testid^='trip-edit-']")].map(
    (el) => el.dataset.testid,
  );

const onSearchInstead = vi.fn();
const onNavigate = vi.fn();
// The app's router would take the click; in a test it must not navigate the page.
const stopNavigation = (e: Event) => e.preventDefault();
document.addEventListener("click", stopNavigation);

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host?.remove();
  host = undefined;
  setStatus("idle");
  flush();
  vi.clearAllMocks();
});

describe("TripEditCard", () => {
  it("applied: title, trip title, lists, three buttons", () => {
    mount({ view: applied, onSearchInstead });
    expect(q("trip-edit")).not.toBeNull();
    expect(text()).toContain("Trip updated");
    expect(text()).toContain("Lisbon · 3 days");
    expect(text()).toContain("Added Time Out Market to day 1.");
    expect(text()).toContain("Time Out Market · Day 1");
    expect(text()).toContain("Belém Tower · Day 2");
    expect(q("trip-edit-open")!.getAttribute("href")).toBe("/trips/t1?view=overview");
    expect(q("trip-edit-undo")).not.toBeNull();
    expect(q("trip-edit-search")).not.toBeNull();
    expect(buttonOrder()).toEqual(["trip-edit-open", "trip-edit-undo", "trip-edit-search"]);
  });

  it("applied with places not found says they were not added", () => {
    mount({ view: { ...applied, unresolved }, onSearchInstead });
    expect(text()).toContain('"Pasteis de Belem" in Lisbon, day 2');
    expect(text()).toContain(
      "These weren't added. Check the spelling, or add them on the trip page.",
    );
  });

  it("not found: its title, the list, and no Undo", () => {
    mount({ view: notFound, onSearchInstead });
    expect(text()).toContain("Couldn't find those places");
    expect(text()).toContain('"Pasteis de Belem" in Lisbon, day 2');
    expect(text()).toContain("Nothing was changed.");
    expect(q("trip-edit-undo")).toBeNull();
    expect(q("trip-edit-open")).not.toBeNull();
    expect(buttonOrder()).toEqual(["trip-edit-search", "trip-edit-open"]);
  });

  it("nothing to change: its title and the summary", () => {
    mount({ view: unchanged, onSearchInstead });
    expect(text()).toContain("Nothing to change");
    expect(text()).toContain("Time Out Market is already on the trip.");
    expect(q("trip-edit-undo")).toBeNull();
    expect(buttonOrder()).toEqual(["trip-edit-open", "trip-edit-search"]);
  });

  it("failed: the message and Search instead only", () => {
    mount({ view: failed, onSearchInstead });
    expect(text()).toContain("I couldn't work that change out. Nothing was changed.");
    expect(q("trip-edit-search")).not.toBeNull();
    expect(q("trip-edit-open")).toBeNull();
    expect(q("trip-edit-undo")).toBeNull();
  });

  it("a co-planner sees the suggestion line and no Undo", () => {
    mount({ view: { ...applied, awaitsOwner: true, canUndo: false } });
    expect(text()).toContain(
      "You're a co-planner on this trip, so your changes go to the owner as suggestions.",
    );
    expect(q("trip-edit-undo")).toBeNull();
  });

  it("Undo: Undoing…, then Undone with Open trip only", async () => {
    mount({ view: applied, onSearchInstead });
    setStatus("undoing");
    flush();
    expect(text()).toContain("Undoing…");
    setStatus("undone");
    flush();
    expect(text()).toContain("Undone. Your trip is back to how it was.");
    expect(q("trip-edit-undo")).toBeNull();
    expect(q("trip-edit-search")).toBeNull();
    expect(q("trip-edit-open")).not.toBeNull();
  });

  it("a stale Undo of a fix says what the toast says: re-open the skipped stops", () => {
    mount({ view: { ...applied, fix: true }, onSearchInstead });
    setStatus("stale");
    flush();
    expect(text()).toContain(FIX_COPY.undoStaleFix);
    expect(text()).not.toContain("Open History on the trip to restore an earlier version.");
  });

  it("a stale Undo points at History", () => {
    mount({ view: applied, onSearchInstead });
    setStatus("stale");
    flush();
    expect(text()).toContain(
      "This trip has changed since, so Undo can't put it back. Open History on the trip to restore an earlier version.",
    );
    expect(q("trip-edit-undo")).toBeNull();
    expect(q("trip-edit-search")).toBeNull();
    expect(q("trip-edit-open")).not.toBeNull();
  });

  it("a failed Undo can be tried again", () => {
    mount({ view: applied, onSearchInstead });
    setStatus("failed");
    flush();
    expect(text()).toContain("Couldn't undo. Try again.");
    expect(q("trip-edit-undo")).not.toBeNull();
  });

  it("the Undo button calls undo with the view", () => {
    const undo = vi.fn(async () => {});
    mount({ view: applied, undo });
    q("trip-edit-undo")!.click();
    expect(undo).toHaveBeenCalledWith(applied);
  });

  it("without an undo prop, Undo goes through undoTripEdit", () => {
    mount({ view: applied });
    q("trip-edit-undo")!.click();
    expect(applyTripEdit.undoTripEdit).toHaveBeenCalledWith(expect.anything(), applied);
  });

  it("searched instead replaces the button and says the trip keeps the change", () => {
    mount({ view: applied, searchedInstead: true, onSearchInstead });
    expect(q("trip-edit-search")).toBeNull();
    expect(text()).toContain("Searched instead");
    expect(text()).toContain("Your trip keeps this change. Undo it if you didn't want it.");
    expect(q("trip-edit-undo")).not.toBeNull();
  });

  it("does not tell a co-planner, or a stale card, to Undo", () => {
    mount({
      view: { ...applied, awaitsOwner: true, canUndo: false },
      searchedInstead: true,
      onSearchInstead,
    });
    expect(text()).not.toContain("Your trip keeps this change.");
    mount({ view: applied, searchedInstead: true, onSearchInstead });
    setStatus("stale");
    flush();
    expect(text()).not.toContain("Your trip keeps this change.");
  });

  it("Search instead calls the host", () => {
    mount({ view: applied, onSearchInstead });
    q("trip-edit-search")!.click();
    expect(onSearchInstead).toHaveBeenCalledTimes(1);
  });

  it("Open trip tells the host it is leaving", async () => {
    mount({ view: applied, onNavigate });
    q("trip-edit-open")!.click();
    // onFlush runs its callback in a microtask, after the click's own flush.
    await Promise.resolve();
    flush();
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("no Search instead without a handler (Ask Lugarly)", () => {
    mount({ view: applied });
    expect(q("trip-edit-search")).toBeNull();
  });
});
