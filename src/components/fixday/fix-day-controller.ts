/* ============================================================
   Fix my day: one controller per host.

   The host holds it, so a host that remounts its rows on every
   saved trip keeps the result row, Undo and a retry in flight.
   FixDay and the co-planner's suggestion are plain async calls,
   never `useMutation` (see authed-query.ts). A position read at
   the tap goes only into the FixDay request: nothing here logs,
   and analytics carry the chip, the role, the outcome and a count.
   ============================================================ */

import { Code, ConnectError } from "@connectrpc/connect";
import type { FixDayResponse } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { createEffect, createSignal, flush as flushSolid } from "solid-js";
import type { AnalyticsEvent, AnalyticsProperties } from "~/lib/analytics";
import type { FixChip, FixDayInput } from "~/lib/api/fix-day";
import type { SuggestedChange } from "~/lib/api/trip-proposals";
import { isTripConflict, type Trip, type TripStop } from "~/lib/api/trips";
import { isOpenStop, nextOpenStop } from "~/lib/dashboard/today";
import { FIX_COPY } from "~/lib/fixday/copy";
import type { FixRole } from "~/lib/fixday/eligible";
import type { TapCoords } from "~/lib/liveday/tap-position";
import { editQuotaReason } from "~/lib/quota-error";
import { fixDayView, type TripEditView } from "~/lib/trips/trip-edit";

export type FixPhase =
  | { kind: "idle" }
  | { kind: "picking"; stopId?: string }
  | { kind: "working"; chip: FixChip }
  | { kind: "done"; view: TripEditView }
  | { kind: "said"; text: string; plans?: boolean };

export interface FixDayDeps {
  fixDay(i: FixDayInput): Promise<FixDayResponse>;
  /** Reads the trip again, writes it where the host reads it, resolves with it. */
  fetchTrip(tripId: string): Promise<Trip>;
  propose(i: { tripId: string; baseVersion: bigint; change: SuggestedChange }): Promise<unknown>;
}

export interface FixDayControllerInput {
  trip: () => Trip;
  dayId: () => string;
  role: () => FixRole;
  online: () => boolean;
  deps: () => FixDayDeps;
  position: () => Promise<TapCoords | undefined>;
  /** Pending reorder saves, then kept ticks. Errors are swallowed: the fix still goes. */
  flush?: () => Promise<void>;
  /** After an applied fix: forget kept ticks for these stops. */
  dropTicks?: (stopIds: string[]) => void;
  apply: (view: TripEditView) => void;
  switchedOff: (err: unknown) => boolean;
  track: (event: AnalyticsEvent, properties?: AnalyticsProperties) => void;
  now?: () => Date;
  newId?: () => string;
}

/** Fixed at the tap: a retry reuses the request id, so the server can tell it is the same fix. */
interface RunAt {
  tripId: string;
  dayId: string;
  requestId: string;
}

type Outcome = "applied" | "nothing" | "sent" | "cap" | "conflict" | "off" | "refused" | "failed";

interface Said {
  phase: Extract<FixPhase, { kind: "said" }>;
  outcome: Outcome;
}

const said = (text: string, outcome: Outcome, plans?: boolean): Said => ({
  phase: plans ? { kind: "said", text, plans } : { kind: "said", text },
  outcome,
});

/**
 * What an error says, first match wins. A conflict reaching this is the
 * second one: the first was retried.
 */
function sayError(err: unknown, switchedOff: (err: unknown) => boolean): Said {
  if (switchedOff(err)) return said(FIX_COPY.off, "off");
  if (editQuotaReason(err) === "edit_daily_limit") {
    const raw = err instanceof ConnectError ? err.rawMessage : "";
    return said(raw || FIX_COPY.capFallback, "cap", true);
  }
  if (isTripConflict(err)) return said(FIX_COPY.conflict, "conflict");
  if (err instanceof ConnectError && err.code === Code.InvalidArgument) {
    // Known coupling to the server's text: it has no code of its own for "not
    // today", only "invalid trip edit: fixes are for today only". Matched on
    // `rawMessage` (`message` carries the "[invalid_argument]" prefix). If the
    // server's wording changes, this falls back to the generic failed line.
    // The raw server text is never shown.
    return err.rawMessage.includes("today only")
      ? said(FIX_COPY.notToday, "refused")
      : said(FIX_COPY.failed, "refused");
  }
  if (err instanceof ConnectError && err.code === Code.Aborted) {
    return said(err.rawMessage || FIX_COPY.abortedFallback, "refused");
  }
  return said(FIX_COPY.failed, "failed");
}

export function createFixDay(p: FixDayControllerInput) {
  const now = () => p.now?.() ?? new Date();
  const newId = () => p.newId?.() ?? crypto.randomUUID();

  const [phase, setPhaseSignal] = createSignal<FixPhase>({ kind: "idle" });
  const [chosen, setChosenSignal] = createSignal<FixChip | undefined>(undefined);

  // Reads lag writes until the next flush, so the handlers read these plain
  // copies; the signals mirror them for the screen.
  let current: FixPhase = { kind: "idle" };
  let running = false;
  // The last preset, so a remounted host's effect does not apply it again.
  let lastPreset: string | undefined;
  // A preset waiting for the trip's OPEN stops; the effect below reads them.
  const [presetAsk, setPresetAsk] = createSignal<{ chip: FixChip; stopId?: string } | undefined>(
    undefined,
  );

  const setPhase = (next: FixPhase) => {
    current = next;
    setPhaseSignal(next);
  };
  const setChosen = (chip: FixChip | undefined) => {
    setChosenSignal(() => chip);
  };

  const openStops = (): TripStop[] => {
    const day = p.trip().days.find((d) => d.id === p.dayId());
    return day ? day.stops.filter(isOpenStop).sort((a, b) => a.orderIndex - b.orderIndex) : [];
  };

  const finish = (chip: FixChip, outcome: Outcome, changes: number) => {
    p.track("fix_day_finished", { reason: chip, outcome, changes });
  };

  /**
   * One send, and on a first conflict one more against the trip as read
   * again, with the same request id.
   */
  async function withRetry<T>(send: (baseVersion: bigint) => Promise<T>, tripId: string) {
    try {
      return await send(p.trip().version);
    } catch (err) {
      if (!isTripConflict(err)) throw err;
      const fresh = await p.deps().fetchTrip(tripId);
      return send(fresh.version);
    }
  }

  async function runOwner(chip: FixChip, stopId: string | undefined, at: RunAt) {
    try {
      await p.flush?.();
    } catch {
      // The fix still goes; the host's own notices cover a failed save.
    }
    let position: TapCoords | undefined;
    try {
      position = await p.position();
    } catch {
      position = undefined;
    }
    const res = await withRetry(
      (baseVersion) =>
        p.deps().fixDay({
          tripId: at.tripId,
          dayId: at.dayId,
          chip,
          stopId,
          position,
          baseVersion,
          requestId: at.requestId,
        }),
      at.tripId,
    );
    const view = fixDayView(res, { tripId: at.tripId, dayId: at.dayId, key: at.requestId });
    if (view.state === "applied") {
      p.dropTicks?.(view.changes.map((c) => c.stopId));
      p.apply(view);
      setPhase({ kind: "done", view });
      finish(chip, "applied", view.changes.length);
    } else {
      setPhase({ kind: "said", text: view.summary || FIX_COPY.failed });
      finish(chip, "nothing", 0);
    }
  }

  async function runCoPlanner(chip: FixChip, stopId: string | undefined, at: RunAt) {
    const change: SuggestedChange = stopId
      ? { kind: "fixDay", dayId: at.dayId, chip, stopId }
      : { kind: "fixDay", dayId: at.dayId, chip };
    await withRetry(
      (baseVersion) => p.deps().propose({ tripId: at.tripId, baseVersion, change }),
      at.tripId,
    );
    setPhase({ kind: "said", text: FIX_COPY.sent });
    finish(chip, "sent", 0);
  }

  function run(chip: FixChip, stopId?: string) {
    if (running || !p.online()) return;
    running = true;
    const role = p.role();
    const at: RunAt = { tripId: p.trip().id, dayId: p.dayId(), requestId: newId() };
    setChosen(chip);
    setPhase({ kind: "working", chip });
    // Land the working state now, before the host's flush reaches a mutation
    // and holds every write made in this frame with it (authed-query.ts).
    flushSolid();
    p.track("fix_day_tapped", { reason: chip, role });
    const go = role === "owner" ? runOwner(chip, stopId, at) : runCoPlanner(chip, stopId, at);
    void go
      .catch((err: unknown) => {
        const s = sayError(err, p.switchedOff);
        setPhase(s.phase);
        finish(chip, s.outcome, 0);
      })
      .finally(() => {
        running = false;
      });
  }

  function openPicker(open: TripStop[], stopId: string | undefined) {
    const given = stopId && open.some((s) => s.id === stopId) ? stopId : undefined;
    setPhase({ kind: "picking", stopId: given ?? nextOpenStop(open, now())?.id });
  }

  // A preset comes from the host's effect, where reading the trip would not
  // track. So the trip is read here, in this effect's compute, and the picker
  // opens from its apply. The ask is cleared there, so a later trip change
  // does not open the picker again.
  createEffect(
    () => {
      const ask = presetAsk();
      return ask ? { ask, open: openStops() } : undefined;
    },
    (v) => {
      if (!v) return;
      setPresetAsk(undefined);
      if (running) return;
      setChosen(v.ask.chip);
      if (v.ask.chip === "closed" && v.open.length > 0) openPicker(v.open, v.ask.stopId);
    },
  );

  return {
    phase,
    chosen,
    busy: () => phase().kind === "working",
    openStops,
    /** From a link: chooses the chip, and for "closed" opens the picker. Never calls FixDay. */
    preset(chip: FixChip, stopId?: string) {
      const key = `${chip}|${stopId ?? ""}`;
      if (running || key === lastPreset) return;
      lastPreset = key;
      setPresetAsk({ chip, stopId });
    },
    tap(chip: FixChip) {
      if (running || !p.online()) return;
      const open = chip === "closed" ? openStops() : [];
      if (open.length > 0) {
        setChosen(chip);
        openPicker(open, undefined);
        return;
      }
      run(chip);
    },
    pick(stopId: string) {
      if (current.kind !== "picking") return;
      setPhase({ kind: "picking", stopId });
    },
    confirm() {
      if (current.kind !== "picking") return;
      run("closed", current.stopId);
    },
    cancel() {
      if (current.kind !== "picking") return;
      setPhase({ kind: "idle" });
      setChosen(undefined);
    },
    dismiss() {
      if (running) return;
      setPhase({ kind: "idle" });
      setChosen(undefined);
    },
  };
}
