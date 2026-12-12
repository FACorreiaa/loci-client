// @vitest-environment happy-dom
import { flush } from "solid-js";
import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Trip } from "@/lib/api/trips";

const setKept = vi.fn();
const setStopNote = vi.fn();
const setDates = vi.fn();
const fetchTrip = vi.fn();

vi.mock("@/lib/api/trips", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/trips")>()),
  fetchTrip: (id: string) => fetchTrip(id),
  fetchTripForSession: async () => null,
  mapTrip: (t: unknown) => t,
  tripTracking: {
    setKept: (...a: unknown[]) => setKept(...a),
    setStopNote: (...a: unknown[]) => setStopNote(...a),
  },
}));
vi.mock("@/lib/api/trip-plan", () => ({
  planApi: { setDates: (...a: unknown[]) => setDates(...a) },
}));
vi.mock("@/lib/toast-store", () => ({ showToast: vi.fn() }));

import { createTripView, type TripViewHandle } from "./createTripView";

const stop = (id: string, name: string, userNote?: string) => ({
  id,
  name,
  poiId: "",
  orderIndex: 0,
  notes: "",
  userNote,
});
const base = (over: Partial<Trip> = {}) =>
  ({
    id: "t1",
    version: 4n,
    cityName: "Lisbon",
    startDate: "2026-11-01",
    days: [
      { id: "d1", dayNumber: 1, stops: [stop("s1", "Castelo"), stop("s2", "Cafe")] },
      { id: "d2", dayNumber: 2, stops: [stop("s3", "Cafe")] },
    ],
    ...over,
  }) as unknown as Trip;

let dispose: () => void = () => {};
afterEach(() => {
  dispose();
  vi.clearAllMocks();
});

async function mountView(trip: Trip, qc = new QueryClient()): Promise<TripViewHandle> {
  fetchTrip.mockResolvedValue(trip);
  let view!: TripViewHandle;
  dispose = render(
    () => (
      <QueryClientProvider client={qc}>
        {(() => {
          view = createTripView({
            tripId: () => "t1",
            sessionId: () => undefined,
            enabled: () => true,
          });
          return null;
        })()}
      </QueryClientProvider>
    ),
    document.body,
  );
  await vi.waitFor(() => expect(view.trip()).toBeDefined());
  return view;
}

describe("trip view keep, notes and dates", () => {
  it("setNote sends the single stop's id and the base version", async () => {
    const view = await mountView(base());
    setStopNote.mockResolvedValue(base({ version: 5n }));
    expect(await view.setNote("castelo", "book ahead")).toBe(true);
    expect(setStopNote).toHaveBeenCalledWith({
      tripId: "t1",
      stopId: "s1",
      note: "book ahead",
      baseVersion: 4n,
    });
    expect(view.trip()?.version).toBe(5n);
  });

  it("an ambiguous stop name sends nothing", async () => {
    const view = await mountView(base());
    expect(await view.setNote("Cafe", "x")).toBe(true);
    expect(setStopNote).not.toHaveBeenCalled();
  });

  it("a failed note send reports false so it can be retried", async () => {
    const view = await mountView(base());
    setStopNote.mockRejectedValue(new ConnectError("down", Code.Unavailable));
    expect(await view.setNote("Castelo", "x")).toBe(false);
  });

  it("setStartDate sets end = start + days - 1", async () => {
    const view = await mountView(base());
    setDates.mockResolvedValue(base({ startDate: "2026-12-30", version: 5n }));
    await view.setStartDate("2026-12-30");
    expect(setDates).toHaveBeenCalledWith("t1", "2026-12-30", "2026-12-31", 4n);
  });

  it("an edit made while busy is queued and sent when the view frees up", async () => {
    const view = await mountView(base());
    let release!: (t: Trip) => void;
    setDates.mockReturnValueOnce(new Promise<Trip>((resolve) => (release = resolve)));
    const first = view.setStartDate("2026-12-01");
    await vi.waitFor(() => expect(view.busy()).toBe(true));
    setStopNote.mockResolvedValue(base({ version: 6n }));
    const queued = view.setNote("Castelo", "later");
    expect(setStopNote).not.toHaveBeenCalled();
    release(base({ startDate: "2026-12-01", version: 5n }));
    await first;
    expect(await queued).toBe(true);
    expect(setStopNote).toHaveBeenCalledWith(
      expect.objectContaining({ stopId: "s1", note: "later", baseVersion: 5n }),
    );
  });

  it("send waits for an edit in flight and sends the version the view then holds", async () => {
    const view = await mountView(base());
    let release!: (t: Trip) => void;
    setDates.mockReturnValueOnce(new Promise<Trip>((resolve) => (release = resolve)));
    const first = view.setStartDate("2026-12-01");
    await vi.waitFor(() => expect(view.busy()).toBe(true));
    const edit = vi.fn(async (current: Trip) => ({ ...current, version: current.version + 1n }));
    const sent = view.send(edit);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(edit).not.toHaveBeenCalled();
    release(base({ startDate: "2026-12-01", version: 5n }));
    await first;
    const saved = await sent;
    expect(edit.mock.calls[0][0].version).toBe(5n);
    expect(saved.version).toBe(6n);
    expect(view.trip()?.version).toBe(6n);
    expect(view.busy()).toBe(false);
  });

  it("send hands a failure back as it is: no toast, no reload", async () => {
    const view = await mountView(base());
    const { showToast } = await import("@/lib/toast-store");
    fetchTrip.mockClear();
    const refused = new ConnectError("stale", Code.FailedPrecondition);
    await expect(view.send(() => Promise.reject(refused))).rejects.toBe(refused);
    expect(showToast).not.toHaveBeenCalled();
    expect(fetchTrip).not.toHaveBeenCalled();
    expect(view.trip()?.version).toBe(4n);
    expect(view.busy()).toBe(false);
  });

  it("fresh reads the trip again and answers with it", async () => {
    const view = await mountView(base());
    fetchTrip.mockResolvedValue(base({ version: 9n }));
    expect((await view.fresh()).version).toBe(9n);
    expect(view.trip()?.version).toBe(9n);
  });

  it("takes the newer trip /trips/:id left in the cache, and does not overwrite it", async () => {
    const qc = new QueryClient();
    // Saved there a moment ago; an edit's answer does not say who is looking.
    const saved = base({ version: 7n, title: "Saved on the trip page" });
    qc.setQueryData(["trips", "detail", "t1"], saved);
    const view = await mountView(base({ viewerRole: "owner" }), qc);
    expect(view.trip()).toMatchObject({ ...saved, viewerRole: "owner" });
    expect(qc.getQueryData<Trip>(["trips", "detail", "t1"])).toMatchObject(saved);

    // An equal version is taken: a tick does not move it.
    fetchTrip.mockResolvedValue(base({ version: 7n, title: "Read again" }));
    await view.fresh();
    expect(view.trip()?.title).toBe("Read again");
    expect(qc.getQueryData<Trip>(["trips", "detail", "t1"])?.title).toBe("Read again");
  });

  it("takes a newer trip saved elsewhere on the page: a place card's add", async () => {
    const qc = new QueryClient();
    const view = await mountView(base({ viewerRole: "owner" }), qc);
    const added = base({ version: 5n, title: "with a new stop" });
    qc.setQueryData(["trips", "detail", "t1"], added);
    flush();
    expect(view.trip()).toMatchObject({
      version: 5n,
      title: "with a new stop",
      viewerRole: "owner",
    });
  });

  it("leaves an older or another trip's copy in the cache alone", async () => {
    const qc = new QueryClient();
    const view = await mountView(base(), qc);
    qc.setQueryData(["trips", "detail", "t1"], base({ version: 3n, title: "older" }));
    qc.setQueryData(["trips", "detail", "t2"], base({ id: "t2", version: 9n, title: "other" }));
    flush();
    expect(view.trip()).toMatchObject({ version: 4n });
    expect(view.trip()?.title).not.toBe("older");
  });

  it("never goes back to a lower version: a slow read cannot undo a newer save", async () => {
    const view = await mountView(base());
    // A read starts while the trip is at version 4 and is slow to answer.
    let answerRead!: (t: Trip) => void;
    fetchTrip.mockReturnValueOnce(new Promise<Trip>((resolve) => (answerRead = resolve)));
    const reading = view.refetch();
    // Meanwhile a save lands at version 5.
    const saved = base({ version: 5n, title: "saved" });
    await view.send(async () => saved);
    expect(view.trip()?.version).toBe(5n);
    // The read answers with what the server had before the save.
    answerRead(base({ version: 4n, title: "old" }));
    await reading;
    expect(view.trip()?.version).toBe(5n);
    expect(view.trip()?.title).toBe("saved");
  });

  it("adopt answers with the trip it kept, and takes a same-version change", async () => {
    const view = await mountView(base({ version: 5n }));
    expect(view.adopt(base({ version: 3n, title: "older" })).version).toBe(5n);
    expect(view.trip()?.title).not.toBe("older");
    // A tick or a link setting changes the trip without moving its version.
    expect(view.adopt(base({ version: 5n, title: "same version" })).title).toBe("same version");
    await vi.waitFor(() => expect(view.trip()?.title).toBe("same version"));
  });

  it("fresh answers with the newer trip the view holds when the read was older", async () => {
    const view = await mountView(base({ version: 5n }));
    fetchTrip.mockResolvedValueOnce(base({ version: 4n }));
    expect((await view.fresh()).version).toBe(5n);
  });

  it("keep waits for an edit in flight, then keeps and returns the trip", async () => {
    const view = await mountView(base());
    let release!: (t: Trip) => void;
    setDates.mockReturnValueOnce(new Promise<Trip>((resolve) => (release = resolve)));
    const edit = view.setStartDate("2026-12-01");
    await vi.waitFor(() => expect(view.busy()).toBe(true));
    setKept.mockResolvedValue(base({ savedAt: "2026-12-02", version: 6n }));
    const kept = view.keep();
    release(base({ version: 5n }));
    await edit;
    expect((await kept)?.savedAt).toBe("2026-12-02");
    expect(setKept).toHaveBeenCalledWith("t1", true);
  });

  it("keep passes Unimplemented through and throws on other failures", async () => {
    const view = await mountView(base());
    const unimplemented = new ConnectError("no", Code.Unimplemented);
    setKept.mockRejectedValueOnce(unimplemented);
    await expect(view.keep()).rejects.toBe(unimplemented);
    setKept.mockRejectedValueOnce(new ConnectError("down", Code.Unavailable));
    await expect(view.keep()).rejects.toThrow("could not be kept");
  });

  it("keep and notes do nothing on a trip that is not the caller's", async () => {
    const view = await mountView(base({ owner: { id: "u" } as Trip["owner"] }));
    expect(await view.keep()).toBeNull();
    expect(await view.setNote("Castelo", "x")).toBe(true);
    expect(setKept).not.toHaveBeenCalled();
    expect(setStopNote).not.toHaveBeenCalled();
  });
});
