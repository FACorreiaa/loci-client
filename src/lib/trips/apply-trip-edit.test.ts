// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vite-plus/test";
import { QueryClient } from "@tanstack/solid-query";
import { flush } from "solid-js";

vi.mock("~/lib/connect-transport", () => ({ transport: {} }));

import { Code, ConnectError } from "@connectrpc/connect";
import { tripKeys, tripTracking, type Trip } from "~/lib/api/trips";
import { FIX_COPY } from "~/lib/fixday/copy";
import { dismissToast, toasts } from "~/lib/toast-store";
import { clearEditHighlights, editHighlights } from "./edit-highlights";
import type { TripEditView } from "./trip-edit";
import { applyTripEdit, undoStatus, undoTripEdit, type UndoDeps } from "./apply-trip-edit";

const trip = (version: bigint) =>
  ({
    id: "t1",
    title: "Lisbon",
    cityName: "Lisbon",
    days: [],
    version,
    savedAt: "2026-12-01T10:00:00Z",
  }) as unknown as Trip;

const view = (key: string, over: Partial<TripEditView> = {}): TripEditView => ({
  key,
  tripId: "t1",
  state: "applied",
  summary: "Added a stop",
  added: [{ id: "s1", name: "Alfama", dayNumber: 1 }],
  changed: [],
  unresolved: [],
  awaitsOwner: false,
  priorVersion: 3n,
  appliedVersion: 4n,
  canUndo: true,
  trip: trip(4n),
  fix: false,
  changes: [],
  ...over,
});

const toastOf = (v: TripEditView) => toasts.find((t) => t.id === `trip-edit-${v.key}`);

describe("applyTripEdit / undoTripEdit", () => {
  let qc: QueryClient;
  let invalidate: ReturnType<typeof vi.spyOn>;
  let onTrip: Mock<(trip: Trip) => void>;
  let deps: { restoreVersion: Mock<UndoDeps["restoreVersion"]> };
  let n = 0;
  let applied: TripEditView;

  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    invalidate = vi.spyOn(qc, "invalidateQueries");
    onTrip = vi.fn<(trip: Trip) => void>();
    deps = { restoreVersion: vi.fn<UndoDeps["restoreVersion"]>().mockResolvedValue(trip(5n)) };
    applied = view(`r${++n}`);
  });
  afterEach(() => {
    for (const id of toasts.map((t) => t.id)) dismissToast(id);
    clearEditHighlights("t1");
    vi.restoreAllMocks();
  });

  it("apply writes the trip, marks versions stale, sets highlights and offers Undo", () => {
    applyTripEdit(qc, applied, { onTrip });
    flush();
    expect(qc.getQueryData<Trip>(tripKeys.detail("t1"))!.version >= 4n).toBe(true);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: tripKeys.versions("t1") });
    expect(editHighlights("t1")?.added.has("s1")).toBe(true);
    expect(editHighlights("t1")?.version).toBe(4n);
    expect(toastOf(applied)).toMatchObject({
      title: "Trip updated",
      ttlMs: 8000,
      action: { label: "Undo" },
    });
    expect(onTrip).toHaveBeenCalledTimes(1);
  });

  it("a view without a trip invalidates the detail and the list", () => {
    applyTripEdit(qc, { ...applied, trip: undefined });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: tripKeys.detail("t1") });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: tripKeys.list() });
  });

  it("a view that is not undoable raises no toast", () => {
    applyTripEdit(qc, { ...applied, canUndo: false });
    flush();
    expect(toasts).toHaveLength(0);
  });

  it("a view that changed nothing does none of that", () => {
    applyTripEdit(qc, { ...applied, state: "unchanged", canUndo: false });
    flush();
    expect(toasts).toHaveLength(0);
    expect(editHighlights("t1")).toBeUndefined();
    expect(qc.getQueryData(tripKeys.detail("t1"))).toBeUndefined();
  });

  it("undo restores the prior version against the applied one", async () => {
    applyTripEdit(qc, applied, { onTrip });
    await undoTripEdit(qc, applied, deps);
    flush();
    expect(deps.restoreVersion).toHaveBeenCalledWith({
      tripId: "t1",
      version: 3n,
      baseVersion: 4n,
    });
    expect(undoStatus(applied)).toBe("undone");
    expect(editHighlights("t1")).toBeUndefined();
    expect(onTrip).toHaveBeenLastCalledWith(expect.objectContaining({ version: 5n }));
    expect(toastOf(applied)?.title).toBe("Change undone");
  });

  it("a trip that moved on is stale; any other error can be tried again", async () => {
    deps.restoreVersion.mockRejectedValueOnce(
      new ConnectError("conflict", Code.FailedPrecondition),
    );
    applyTripEdit(qc, applied);
    await undoTripEdit(qc, applied, deps);
    flush();
    expect(undoStatus(applied)).toBe("stale");
    expect(toastOf(applied)?.title).toBe(
      "This trip has changed since. Use History on the trip to go back.",
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: tripKeys.detail("t1") });

    const other = view(`r${++n}`);
    deps.restoreVersion.mockRejectedValueOnce(new Error("offline"));
    applyTripEdit(qc, other);
    await undoTripEdit(qc, other, deps);
    flush();
    expect(undoStatus(other)).toBe("failed");
    expect(toastOf(other)).toBeUndefined();
    await undoTripEdit(qc, other, deps);
    flush();
    expect(undoStatus(other)).toBe("undone");
  });

  it("the toast's Undo flips the card's status", async () => {
    const spy = vi.spyOn(tripTracking, "restoreVersion").mockResolvedValue(trip(5n));
    applyTripEdit(qc, applied);
    flush();
    await toastOf(applied)!.action!.run!();
    flush();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(undoStatus(applied)).toBe("undone");
  });

  it("a hook that throws does not turn a good Undo into a failed one", async () => {
    applyTripEdit(qc, applied, {
      onTrip: () => {
        throw new Error("page is gone");
      },
    });
    await undoTripEdit(qc, applied, deps);
    flush();
    expect(undoStatus(applied)).toBe("undone");
  });

  it("Undo from the card and from the toast restores once", async () => {
    applyTripEdit(qc, applied);
    await Promise.all([undoTripEdit(qc, applied, deps), undoTripEdit(qc, applied, deps)]);
    await undoTripEdit(qc, applied, deps);
    flush();
    expect(deps.restoreVersion).toHaveBeenCalledTimes(1);
    expect(undoStatus(applied)).toBe("undone");
  });

  it("a replay after Undo raises no toast, sets no highlights and stays undone", async () => {
    applyTripEdit(qc, applied);
    await undoTripEdit(qc, applied, deps);
    dismissToast("trip-edit-" + applied.key);
    flush();
    applyTripEdit(qc, applied);
    flush();
    expect(toasts).toHaveLength(0);
    expect(editHighlights("t1")).toBeUndefined();
    expect(undoStatus(applied)).toBe("undone");
  });

  it("a replay after Undo does not put the older trip back", async () => {
    applyTripEdit(qc, applied);
    await undoTripEdit(qc, applied, deps);
    expect(qc.getQueryData<Trip>(tripKeys.detail("t1"))!.version).toBe(5n);
    applyTripEdit(qc, applied);
    expect(qc.getQueryData<Trip>(tripKeys.detail("t1"))!.version).toBe(5n);
  });

  it("a first apply does not overwrite a newer cached trip", () => {
    qc.setQueryData(tripKeys.detail("t1"), trip(7n));
    applyTripEdit(qc, applied);
    expect(qc.getQueryData<Trip>(tripKeys.detail("t1"))!.version).toBe(7n);
  });

  it("a stale Undo of a fix says how to re-open skipped stops", async () => {
    const v = view("rf", { fix: true });
    applyTripEdit(qc, v);
    deps.restoreVersion.mockRejectedValue(
      new ConnectError("trip version conflict", Code.FailedPrecondition),
    );
    await undoTripEdit(qc, v, deps);
    flush();
    expect(toastOf(v)?.title).toBe(FIX_COPY.undoStaleFix);
  });

  it("a stale Undo of any other edit keeps the History line", async () => {
    const v = view("rg");
    applyTripEdit(qc, v);
    deps.restoreVersion.mockRejectedValue(
      new ConnectError("trip version conflict", Code.FailedPrecondition),
    );
    await undoTripEdit(qc, v, deps);
    flush();
    expect(toastOf(v)?.title).toBe(
      "This trip has changed since. Use History on the trip to go back.",
    );
  });

  it("a finish raises one day-finished toast, and not again on a replay", () => {
    const v = view("rf2", {
      fix: true,
      finish: { points: 30, dayFinished: true, tripFinished: false, dayId: "d1", dayNumber: 1 },
    });
    applyTripEdit(qc, v);
    applyTripEdit(qc, v);
    flush();
    expect(toasts.filter((t) => t.id === "field-day-d1").map((t) => t.title)).toEqual([
      "Day 1 finished · +30 field score",
    ]);
  });
});
