// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { QueryClient } from "@tanstack/solid-query";
import { createRoot } from "solid-js";

vi.mock("~/lib/connect-transport", () => ({ transport: {} }));

import { tripKeys, type Trip } from "~/lib/api/trips";
import { dismissToast, toasts } from "~/lib/toast-store";
import { deleteTripWithUndo } from "./delete-with-undo";

const trip = (id: string) =>
  ({
    id,
    title: id,
    cityName: "Lisbon",
    days: [],
    version: 3n,
    savedAt: "2026-12-01T10:00:00Z",
  }) as unknown as Trip;

afterEach(() => {
  for (const id of toasts.map((t) => t.id)) dismissToast(id);
});

describe("deleteTripWithUndo", () => {
  let qc: QueryClient;
  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(tripKeys.list(), [trip("a"), trip("b")]);
    qc.setQueryData(tripKeys.detail("a"), trip("a"));
  });

  it("delete removes the row and Undo calls restoreDeleted", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const restoreDeleted = vi.fn().mockResolvedValue(trip("a"));

    await deleteTripWithUndo(qc, trip("a"), { remove, restoreDeleted });

    expect(remove).toHaveBeenCalledWith("a");
    expect((qc.getQueryData(tripKeys.list()) as Trip[]).map((t) => t.id)).toEqual(["b"]);
    expect(qc.getQueryData(tripKeys.detail("a"))).toBeUndefined();
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({
      title: "Trip deleted",
      action: { label: "Undo" },
      ttlMs: 8000,
    });

    const invalidate = vi.spyOn(qc, "invalidateQueries");
    await toasts[0].action!.run!();
    expect(restoreDeleted).toHaveBeenCalledWith("a");
    const keys = invalidate.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toContainEqual(tripKeys.list());
    expect(keys).toContainEqual(tripKeys.detail("a"));
  });

  it("the undo toast survives a route change and still restores", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const restoreDeleted = vi.fn().mockResolvedValue(trip("a"));

    // The caller (the editor) is a reactive root that unmounts when the app
    // navigates to /trips straight after the delete.
    let disposeRoute!: () => void;
    const done = createRoot((dispose) => {
      disposeRoute = dispose;
      return deleteTripWithUndo(qc, trip("a"), { remove, restoreDeleted });
    });
    await done;
    disposeRoute();

    expect(toasts.map((t) => t.title)).toEqual(["Trip deleted"]);
    await toasts[0].action!.run!();
    expect(restoreDeleted).toHaveBeenCalledWith("a");
  });

  it("shows no toast and keeps the cache when the delete fails", async () => {
    const remove = vi.fn().mockRejectedValue(new Error("boom"));
    const restoreDeleted = vi.fn();

    await expect(deleteTripWithUndo(qc, trip("a"), { remove, restoreDeleted })).rejects.toThrow(
      "boom",
    );
    expect(toasts).toHaveLength(0);
    expect((qc.getQueryData(tripKeys.list()) as Trip[]).map((t) => t.id)).toEqual(["a", "b"]);
  });
});
