/* ============================================================
   The trip behind an itinerary page, and the edits made to it.

   The page opens by chat session; the trip is found from that
   (or from a trip id it was handed), held here, and every edit
   goes to TripService with the version this copy was read at.
   The trip that comes back replaces this copy and the one
   /trips/:id reads, so the two screens never disagree.

   Held in signals and loaded imperatively on purpose: reading
   a v6 `useQuery`'s `.data` on this route suspends to the
   app-wide `<Loading>` and blanks the whole page.
   ============================================================ */

import { createEffect, createMemo, createSignal, flush, onCleanup, onSettled } from "solid-js";
import { Code, ConnectError } from "@connectrpc/connect";
import { useQueryClient } from "@tanstack/solid-query";
import {
  fetchTrip,
  fetchTripForSession,
  isTripConflict,
  newerTrip,
  tripEdits,
  tripKeys,
  tripTracking,
  mapTrip,
  type Trip,
  type TripStop,
} from "@/lib/api/trips";
import { planApi } from "@/lib/api/trip-plan";
import { noteTripTrackingUnimplemented } from "@/lib/api/trip-capability-state";
import { endDateFor, stopForNote } from "./save";
import { showToast } from "@/lib/toast-store";
import { findTripStop, orderAfterNudge } from "./trip-view";
import { awaitingChecks } from "~/lib/stop-check";

/** "stale" is a copy kept on this device, shown because the trip could not be read. */
/** How long after a first read to look again for the map's answers. */
const CHECKS_RECHECK_MS = 10_000;
/** What the server accepts for one stop note. */
const MAX_NOTE_LENGTH = 2000;

export type TripViewStatus = "idle" | "loading" | "ready" | "stale" | "none" | "error";

export interface TripViewOptions {
  /** A trip id the page already knows (from the URL or the finished run). */
  tripId: () => string | undefined;
  /** The chat session the itinerary was generated in. */
  sessionId: () => string | undefined;
  /** False while there is nobody signed in, or nothing to look up yet. */
  enabled: () => boolean;
  /** Called with every trip this view takes on: loaded, edited or refreshed. */
  onTrip?: (trip: Trip) => void;
  /**
   * The copy of the trip kept on this device, asked for only when the trip
   * cannot be read. It is shown as it was and cannot be edited.
   */
  deviceCopy?: () => Promise<Trip | undefined>;
}

export function createTripView(opts: TripViewOptions) {
  const qc = useQueryClient();
  const [trip, setTrip] = createSignal<Trip | undefined>();
  const [status, setStatus] = createSignal<TripViewStatus>("idle");
  const [busy, setBusy] = createSignal(false);
  // A load that finishes after a newer one started must not win.
  let loadSeq = 0;

  // What the view holds, kept outside the signal: a read of `trip()` lags its
  // write, and the cache listener below runs inside adopt's own cache write.
  let holding: { id: string; version: bigint } | undefined;
  let writing = false;

  const adopt = (next: Trip): Trip => {
    const held = trip();
    const prev = held?.id === next.id ? held : undefined;
    // A trip's version only goes up: a lower one is an answer overtaken on
    // its way here (a slow read landing after a save), and is not shown. The
    // save may have been made on /trips/:id, so its copy counts as well.
    const newest = newerTrip(qc.getQueryData<Trip>(tripKeys.detail(next.id)), next);
    if (prev && newest.version < prev.version) return prev;
    // Edit responses carry the trip but not who is looking at it; that does
    // not change with an edit, so it is kept from the trip as it was read.
    const merged: Trip = {
      ...newest,
      viewerRole: newest.viewerRole ?? next.viewerRole ?? prev?.viewerRole,
      owner: newest.owner ?? next.owner ?? prev?.owner,
      members: newest.members ?? next.members ?? prev?.members,
    };
    // The server keeps a draft on any edit: a changed savedAt means the lists
    // behind /trips and Saved are out of date.
    if (prev && prev.savedAt !== merged.savedAt) {
      void qc.invalidateQueries({ queryKey: tripKeys.list() });
    }
    setTrip(merged);
    holding = { id: merged.id, version: merged.version };
    setStatus("ready");
    writing = true;
    try {
      qc.setQueryData(tripKeys.detail(merged.id), merged);
    } finally {
      writing = false;
    }
    opts.onTrip?.(merged);
    // Returned because a read of `trip()` right after the write would still
    // see the previous trip until the write lands.
    return merged;
  };

  // A save made elsewhere on the page lands in the shared cache, not here: a
  // place card's "Add to trip" on the trip this page shows. Take it when it is
  // newer, so the new stop is on the day at once and the next edit is sent
  // against the version the server has. Equal or lower is this view's own
  // write coming back, or an older copy: left alone.
  // eslint-disable-next-line solid/reactivity -- a cache listener: it reads the view when the cache changes
  const unsubscribe = qc.getQueryCache().subscribe((event) => {
    if (writing || !holding || event.type !== "updated" || event.action.type !== "success") return;
    const key = tripKeys.detail(holding.id);
    if (event.query.queryKey.length !== key.length) return;
    if (!key.every((part, i) => event.query.queryKey[i] === part)) return;
    const cached = event.query.state.data as Trip | undefined;
    if (cached && cached.version > holding.version) adopt(cached);
  });
  onCleanup(unsubscribe);

  // The server looks a new trip's places up on the map behind the response
  // that first shows them, so the first read of a fresh trip carries no
  // checks. One more read a little later picks them up. Once per trip: where
  // checks are switched off there is nothing to wait for.
  const askedAgain = new Set<string>();
  let againTimer: ReturnType<typeof setTimeout> | undefined;
  const awaitChecks = (t: Trip) => {
    if (askedAgain.has(t.id) || !awaitingChecks(t.days)) return;
    askedAgain.add(t.id);
    clearTimeout(againTimer);
    againTimer = setTimeout(() => {
      if (trip()?.id === t.id && !busy()) void load();
    }, CHECKS_RECHECK_MS);
  };
  onCleanup(() => clearTimeout(againTimer));

  const load = async () => {
    if (!opts.enabled()) {
      setStatus("idle");
      return;
    }
    const tripId = opts.tripId();
    const sessionId = opts.sessionId();
    if (!tripId && !sessionId) return;
    const seq = ++loadSeq;
    if (!trip() || status() === "stale") setStatus(trip() ? "stale" : "loading");
    try {
      const found = tripId ? await fetchTrip(tripId) : await fetchTripForSession(sessionId!);
      if (seq !== loadSeq) return;
      if (found) {
        adopt(found);
        awaitChecks(found);
      } else if (!trip()) setStatus("none");
    } catch {
      if (seq !== loadSeq) return;
      // A trip already on screen stays; a failed refresh is not a reason to
      // take the traveller's plan away.
      if (trip()) return;
      const kept = await opts.deviceCopy?.().catch(() => undefined);
      if (seq !== loadSeq) return;
      if (kept) {
        setTrip(kept);
        setStatus("stale");
      } else {
        setStatus("error");
      }
    }
  };

  // What to load, as one string: the effect runs whenever its compute does,
  // and the memo is what keeps an unchanged answer from loading again.
  const target = createMemo(
    () => `${opts.enabled() ? 1 : 0}|${opts.tripId() ?? ""}|${opts.sessionId() ?? ""}`,
  );
  createEffect(
    () => target(),
    () => {
      void load();
    },
  );

  const onVisible = () => {
    if (document.visibilityState === "visible" && trip() && !busy()) void load();
  };

  // Back on the network: swap the device copy for the real trip.
  const onOnline = () => {
    if (status() === "stale" || status() === "error") void load();
  };

  // Someone else may have changed the trip while this tab was in the
  // background: a co-planner, the trip editor in another tab, Telegram.
  onSettled(() => {
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  });

  /**
   * Runs one edit against the trip as it stands. Returns whether it stuck.
   * A conflict means the trip changed elsewhere: the latest is fetched and
   * shown, and the traveller is told, rather than their edit silently
   * overwriting someone else's.
   */
  const run = async (
    edit: (current: Trip) => Promise<Trip> | null,
    passThrough?: (err: unknown) => boolean,
  ): Promise<boolean> => {
    const current = trip();
    if (!current || busy()) return false;
    const pending = edit(current);
    if (!pending) return false;
    setBusy(true);
    try {
      adopt(await pending);
      return true;
    } catch (err) {
      // The caller has its own answer for this failure (Save's fallback).
      if (passThrough?.(err)) throw err;
      if (isTripConflict(err)) {
        await load();
        showToast({
          id: `trip-conflict-${current.id}`,
          title: "This trip changed somewhere else. Showing the latest.",
        });
      } else {
        showToast({
          id: `trip-edit-failed-${current.id}`,
          title: "Couldn't save that change. Try again.",
        });
      }
      return false;
    } finally {
      setBusy(false);
      // Land the new trip and the free view now: the queued edits below read
      // both, and a read before the flush would still see the old values.
      flush();
      void flushQueued();
    }
  };

  // An edit made while another is in flight is not dropped: the latest one
  // per field waits here and goes out when the view is free. Its promise
  // settles with the real outcome.
  const queued = new Map<
    string,
    { send: () => Promise<boolean>; waiters: ((ok: boolean) => void)[] }
  >();
  const enqueue = (key: string, send: () => Promise<boolean>) =>
    new Promise<boolean>((resolve) => {
      const waiting = queued.get(key);
      queued.set(key, { send, waiters: [...(waiting?.waiters ?? []), resolve] });
    });
  const flushQueued = async () => {
    for (const [key, entry] of queued) {
      if (busy()) return;
      queued.delete(key);
      const ok = await entry.send().catch(() => false);
      for (const resolve of entry.waiters) resolve(ok);
    }
  };

  const sendNote = async (stopName: string, note: string): Promise<boolean> => {
    let sent = true;
    const stuck = await run((t) => {
      const found = t.owner ? undefined : stopForNote(t, stopName);
      if (!found || (found.userNote ?? "") === note) return null;
      sent = false;
      return tripTracking
        .setStopNote({
          tripId: t.id,
          stopId: found.id,
          note: note.slice(0, MAX_NOTE_LENGTH),
          baseVersion: t.version,
        })
        .catch((err: unknown) => {
          noteTripTrackingUnimplemented(qc, err);
          throw err;
        });
    });
    // Nothing to send (device only, or unchanged) counts as done.
    return sent || stuck;
  };

  const sendStartDate = async (isoDate: string): Promise<boolean> => {
    let sent = true;
    const stuck = await run((t) => {
      if (t.owner || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
      if (t.startDate?.slice(0, 10) === isoDate) return null;
      const year = Number(isoDate.slice(0, 4));
      if (year < 2000 || year > 2100) return null;
      sent = false;
      return planApi
        .setDates(t.id, isoDate, endDateFor(isoDate, t.days.length), t.version)
        .then(mapTrip);
    });
    return sent || stuck;
  };

  return {
    trip,
    status,
    busy,
    /** Only the owner edits here; a co-planner suggests from the trip page. */
    canEdit: () => {
      const t = trip();
      return !!t && status() === "ready" && (t.viewerRole ?? "owner") === "owner";
    },
    refetch: load,
    adopt,
    /**
     * One edit from a caller that queues and retries by itself (the live
     * day's reorder queue). Unlike the edits below it waits for an edit in
     * flight instead of being dropped, is handed the trip as it stands then
     * (so it sends the version this view holds, whatever the caller last
     * saw), and throws what the server said with no toast and no reload.
     */
    send: async (edit: (current: Trip) => Promise<Trip>): Promise<Trip> => {
      for (let waited = 0; busy() && waited < 10_000; waited += 50) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const current = trip();
      if (!current) throw new Error("There is no trip to edit");
      setBusy(true);
      try {
        return adopt(await edit(current));
      } finally {
        setBusy(false);
        flush();
        void flushQueued();
      }
    },
    /** Reads the trip again and answers with what this view then holds. */
    fresh: async (): Promise<Trip> => {
      await load();
      const current = trip();
      if (!current) throw new Error("The trip could not be read");
      return current;
    },
    /**
     * Keeps the trip (Save). Owner-only: resolves with the kept trip, or null
     * when there is no trip of the caller's to keep. Waits for an edit in
     * flight, and throws when the keep fails; an Unimplemented answer is
     * passed through so Save can fall back to the bookmark alone.
     */
    keep: async (): Promise<Trip | null> => {
      for (let waited = 0; busy() && waited < 5000; waited += 50) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const current = trip();
      if (!current || current.owner) return null;
      const ok = await run(
        (t) => tripTracking.setKept(t.id, true),
        (err) => err instanceof ConnectError && err.code === Code.Unimplemented,
      );
      if (!ok) throw new Error("The trip could not be kept");
      return trip() ?? null;
    },
    /**
     * The traveller's note for the one stop with this name; resolves with
     * whether it is settled (sent, or nothing to send), so a failed send can
     * be tried again. Several or no matching stops stay on the device.
     */
    // eslint-disable-next-line solid/reactivity -- called from event handlers, reads the current state then
    setNote: (stopName: string, note: string): Promise<boolean> =>
      busy()
        ? // eslint-disable-next-line solid/reactivity -- runs later, when the view is free
          enqueue(`note:${stopName}`, () => sendNote(stopName, note))
        : sendNote(stopName, note),
    /** Day 1 on this date; the last day follows from how many days there are. */
    // eslint-disable-next-line solid/reactivity -- called from event handlers, reads the current state then
    setStartDate: (isoDate: string): Promise<boolean> =>
      busy()
        ? // eslint-disable-next-line solid/reactivity -- runs later, when the view is free
          enqueue("start", () => sendStartDate(isoDate))
        : sendStartDate(isoDate),
    /** One place up or down within its day. */
    nudge: (tripStopId: string, direction: "up" | "down") =>
      run((t) => {
        const order = orderAfterNudge(t, tripStopId, direction);
        return order ? tripEdits.reorder({ tripId: t.id, baseVersion: t.version, ...order }) : null;
      }),
    /** To the end of another day. */
    moveToDay: (tripStopId: string, toDayId: string) =>
      run((t) => {
        const found = findTripStop(t, tripStopId);
        const to = t.days.find((d) => d.id === toDayId);
        if (!found || !to || found.day.id === toDayId) return null;
        return tripEdits.move({
          tripId: t.id,
          stopId: tripStopId,
          toDayId,
          toIndex: to.stops.length,
          baseVersion: t.version,
        });
      }),
    remove: (tripStopId: string) =>
      run((t) =>
        findTripStop(t, tripStopId)
          ? tripEdits.remove({ tripId: t.id, stopId: tripStopId, baseVersion: t.version })
          : null,
      ),
    /** After `afterStopId` when given, otherwise at the end of the day. */
    add: (dayId: string, stop: NewStop, afterStopId?: string) =>
      run((t) =>
        t.days.some((d) => d.id === dayId)
          ? tripEdits.add({
              tripId: t.id,
              dayId,
              stop: { id: "", orderIndex: 0, notes: "", poiId: "", ...stop },
              baseVersion: t.version,
              afterStopId,
            })
          : null,
      ),
  };
}

/** What a caller says about a stop it wants added; the rest is the server's. */
export type NewStop = Pick<TripStop, "name"> &
  Partial<Pick<TripStop, "poiId" | "notes" | "latitude" | "longitude" | "address">>;

export type TripViewHandle = ReturnType<typeof createTripView>;
