// @vitest-environment happy-dom
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  FixChangeKind,
  FixDayResponseSchema,
  TripPace,
  type FixDayResponse,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { Trip, TripStop } from "~/lib/api/trips";
import type { FixDayInput } from "~/lib/api/fix-day";
import { FIX_COPY } from "~/lib/fixday/copy";
import type { FixRole } from "~/lib/fixday/eligible";
import { ABORTED_FALLBACK, EDIT_LIMIT_FALLBACK, QUOTA_REASON_HEADER } from "~/lib/quota-error";
import type { TripEditView } from "~/lib/trips/trip-edit";
import { createFixDay, type FixDayControllerInput, type FixDayDeps } from "./fix-day-controller";

// Tuesday 20 Oct 2026, 08:30 local.
const NOW = new Date(2026, 9, 20, 8, 30);

const stop = (id: string, orderIndex: number, startMinute: number, mark?: TripStop["mark"]) =>
  ({ id, poiId: "", name: id, notes: "", orderIndex, startMinute, mark }) as TripStop;

const makeTrip = (stops: TripStop[], version = 4n): Trip => ({
  id: "t1",
  userId: "u1",
  cityName: "Lisbon",
  title: "Lisbon",
  constraints: { pace: TripPace.UNSPECIFIED, interests: [] },
  stays: [],
  flights: [],
  days: [{ id: "d1", dayNumber: 1, date: "2026-10-20", stops }],
  version,
  createdAt: "",
  updatedAt: "",
});

const openDay = [stop("s1", 0, 9 * 60), stop("s2", 1, 11 * 60), stop("s3", 2, 13 * 60)];

const protoTrip = { id: "t1", title: "Lisbon", version: 5n, days: [{ id: "d1", dayNumber: 1 }] };

const applied = (changes: { stopId: string; why: string }[] = []) =>
  create(FixDayResponseSchema, {
    trip: protoTrip as never,
    priorVersion: 4n,
    appliedVersion: 5n,
    summary: "Moved your afternoon.",
    changes: changes.map((c) => ({ kind: FixChangeKind.RETIMED, ...c })),
  });

const nothing = (summary = "You're on time. Nothing to fix.") =>
  create(FixDayResponseSchema, { priorVersion: 4n, appliedVersion: 4n, summary });

const conflict = () => new ConnectError("trip version mismatch", Code.FailedPrecondition);

interface Setup {
  calls: string[];
  fixDay: ReturnType<typeof vi.fn<(i: FixDayInput) => Promise<FixDayResponse>>>;
  fetchTrip: ReturnType<typeof vi.fn<FixDayDeps["fetchTrip"]>>;
  propose: ReturnType<typeof vi.fn<FixDayDeps["propose"]>>;
  apply: ReturnType<typeof vi.fn<(v: TripEditView) => void>>;
  dropTicks: ReturnType<typeof vi.fn<(ids: string[]) => void>>;
  switchedOff: ReturnType<typeof vi.fn<(err: unknown) => boolean>>;
  track: ReturnType<typeof vi.fn<FixDayControllerInput["track"]>>;
  position: ReturnType<typeof vi.fn<FixDayControllerInput["position"]>>;
  hostFlush: ReturnType<typeof vi.fn<() => Promise<void>>>;
  fix: ReturnType<typeof createFixDay>;
  /** The host's trip and day, as signals a test can move. */
  setTrip: (t: Trip) => void;
  setDayId: (id: string) => void;
}

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const d of disposers.splice(0)) d();
});

const setup = (
  o: {
    role?: FixRole;
    online?: boolean;
    stops?: TripStop[];
    fixDay?: (i: FixDayInput) => Promise<FixDayResponse>;
    apply?: (v: TripEditView) => void;
    dropTicks?: (ids: string[]) => void;
  } = {},
): Setup => {
  const calls: string[] = [];
  const fixDay = vi.fn(async (i: FixDayInput) => {
    calls.push("fixDay");
    return o.fixDay ? o.fixDay(i) : applied();
  });
  const fetchTrip = vi.fn(async () => makeTrip(o.stops ?? openDay, 5n));
  const propose = vi.fn(async () => ({}));
  const apply = vi.fn(o.apply ?? (() => {}));
  const dropTicks = vi.fn(o.dropTicks ?? (() => {}));
  const [trip, setTrip] = createSignal(makeTrip(o.stops ?? openDay));
  const [dayId, setDayId] = createSignal("d1");
  const switchedOff = vi.fn(
    (err: unknown) => err instanceof ConnectError && err.code === Code.Unimplemented,
  );
  const track = vi.fn();
  const position = vi.fn(async () => {
    calls.push("position");
    return { latitude: 38.7, longitude: -9.1 };
  });
  const hostFlush = vi.fn(async () => {
    calls.push("flush");
  });
  let n = 0;
  let fix!: ReturnType<typeof createFixDay>;
  createRoot((d) => {
    disposers.push(d);
    fix = createFixDay({
      trip,
      dayId,
      role: () => o.role ?? "owner",
      online: () => o.online ?? true,
      deps: () => ({ fixDay, fetchTrip, propose }),
      position,
      flush: hostFlush,
      dropTicks,
      apply,
      switchedOff,
      track,
      now: () => NOW,
      newId: () => `req-${++n}`,
    });
  });
  return {
    calls,
    fixDay,
    fetchTrip,
    propose,
    apply,
    dropTicks,
    switchedOff,
    track,
    position,
    hostFlush,
    fix,
    setTrip: (t) => setTrip(() => t),
    setDayId: (id) => setDayId(id),
  };
};

/** The day's stops, with one stop's mark changed: a tick made while the picker is open. */
const ticked = (stops: TripStop[], id: string) =>
  makeTrip(stops.map((x) => (x.id === id ? { ...x, mark: "done" as const } : x)));

/** Lets every pending promise in the run settle, then lands the writes. */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 0));
  flush();
};

describe("createFixDay: the owner's run", () => {
  it("applied: flushes, then sends, applies once and shows the row", async () => {
    const s = setup();
    s.fix.tap("running_late");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "working", chip: "running_late" });
    expect(s.fix.busy()).toBe(true);
    await settle();
    expect(s.calls).toEqual(["flush", "position", "fixDay"]);
    expect(s.fixDay.mock.calls[0][0]).toMatchObject({
      tripId: "t1",
      dayId: "d1",
      chip: "running_late",
      baseVersion: 4n,
      requestId: "req-1",
      position: { latitude: 38.7, longitude: -9.1 },
    });
    expect(s.apply).toHaveBeenCalledTimes(1);
    expect(s.apply.mock.calls[0][0]).toMatchObject({ state: "applied", key: "req-1" });
    const phase = s.fix.phase();
    expect(phase.kind).toBe("done");
    expect(s.fix.busy()).toBe(false);
  });

  it("applied: drops kept ticks for the changed stops only", async () => {
    const s = setup({
      fixDay: async () =>
        applied([
          { stopId: "s1", why: "Shut by then." },
          { stopId: "s2", why: "Later start." },
        ]),
    });
    s.fix.tap("running_late");
    await settle();
    expect(s.dropTicks).toHaveBeenCalledWith(["s1", "s2"]);
    expect(s.dropTicks.mock.invocationCallOrder[0]).toBeLessThan(
      s.apply.mock.invocationCallOrder[0],
    );
  });

  it("reads the trip's version after the host flush, not at the tap", async () => {
    let version = 4n;
    const fixDay = vi.fn(async (_i: FixDayInput) => applied());
    let fix!: ReturnType<typeof createFixDay>;
    createRoot((d) => {
      disposers.push(d);
      fix = createFixDay({
        trip: () => makeTrip(openDay, version),
        dayId: () => "d1",
        role: () => "owner",
        online: () => true,
        deps: () => ({ fixDay, fetchTrip: vi.fn(), propose: vi.fn() }),
        position: async () => undefined,
        // The host's pending reorder saves bump the version.
        flush: async () => {
          version = 6n;
        },
        apply: vi.fn(),
        switchedOff: () => false,
        track: vi.fn(),
        now: () => NOW,
        newId: () => "r",
      });
    });
    fix.tap("raining");
    await settle();
    expect(fixDay.mock.calls[0][0].baseVersion).toBe(6n);
  });

  it("a host flush that fails does not stop the fix", async () => {
    const s = setup();
    s.hostFlush.mockRejectedValueOnce(new Error("save failed"));
    s.fix.tap("raining");
    await settle();
    expect(s.fixDay).toHaveBeenCalledTimes(1);
    expect(s.fix.phase().kind).toBe("done");
  });

  it("nothing to do shows the server's words and applies nothing", async () => {
    const s = setup({ fixDay: async () => nothing() });
    s.fix.tap("running_late");
    await settle();
    expect(s.apply).not.toHaveBeenCalled();
    expect(s.dropTicks).not.toHaveBeenCalled();
    expect(s.fix.phase()).toEqual({ kind: "said", text: "You're on time. Nothing to fix." });
  });
});

const capError = (raw: string) =>
  new ConnectError(
    raw,
    Code.ResourceExhausted,
    new Headers({ [QUOTA_REASON_HEADER]: "edit_daily_limit" }),
  );

describe("createFixDay: errors", () => {
  it("the cap shows the server's message with plans, else the fallback", async () => {
    const s = setup({
      fixDay: async () => {
        throw capError("You've used your 20 AI edits for today.");
      },
    });
    s.fix.tap("raining");
    await settle();
    expect(s.fix.phase()).toEqual({
      kind: "said",
      text: "You've used your 20 AI edits for today.",
      plans: true,
    });
    expect(s.apply).not.toHaveBeenCalled();

    const t = setup({
      fixDay: async () => {
        throw capError("");
      },
    });
    t.fix.tap("raining");
    await settle();
    expect(t.fix.phase()).toEqual({ kind: "said", text: EDIT_LIMIT_FALLBACK, plans: true });
  });

  it("a conflict reads the trip again and retries once with its version and the same request id", async () => {
    let n = 0;
    const s = setup({
      fixDay: async () => {
        if (n++ === 0) throw conflict();
        return applied();
      },
    });
    s.fix.tap("cut_one");
    await settle();
    expect(s.fetchTrip).toHaveBeenCalledTimes(1);
    expect(s.fetchTrip).toHaveBeenCalledWith("t1");
    expect(s.fixDay).toHaveBeenCalledTimes(2);
    const [first, second] = s.fixDay.mock.calls.map((c) => c[0]);
    expect(first.baseVersion).toBe(4n);
    expect(second.baseVersion).toBe(5n);
    expect(second.requestId).toBe(first.requestId);
    expect(second.position).toEqual(first.position);
    // One flush, one position read, one "tapped".
    expect(s.hostFlush).toHaveBeenCalledTimes(1);
    expect(s.position).toHaveBeenCalledTimes(1);
    expect(s.track.mock.calls.filter(([e]) => e === "fix_day_tapped")).toHaveLength(1);
    expect(s.fix.phase().kind).toBe("done");
  });

  it("a second conflict says the trip changed", async () => {
    const s = setup({
      fixDay: async () => {
        throw conflict();
      },
    });
    s.fix.tap("cut_one");
    await settle();
    expect(s.fixDay).toHaveBeenCalledTimes(2);
    expect(s.fix.phase()).toEqual({ kind: "said", text: FIX_COPY.conflict });
  });

  it("Unimplemented turns the switch off and says so", async () => {
    const err = new ConnectError("no", Code.Unimplemented);
    const s = setup({
      fixDay: async () => {
        throw err;
      },
    });
    s.fix.tap("raining");
    await settle();
    expect(s.switchedOff).toHaveBeenCalledWith(err);
    expect(s.fix.phase()).toEqual({ kind: "said", text: FIX_COPY.off });
  });

  it("not today: the client line, never the raw server text", async () => {
    // The exact server sentence. The match is on "today only" (see the controller).
    const s = setup({
      fixDay: async () => {
        throw new ConnectError("invalid trip edit: fixes are for today only", Code.InvalidArgument);
      },
    });
    s.fix.tap("running_late");
    await settle();
    expect(s.fix.phase()).toEqual({ kind: "said", text: FIX_COPY.notToday });
    expect(FIX_COPY.notToday).toBe("Fix my day only works on today's plan.");
    expect(s.apply).not.toHaveBeenCalled();
  });

  it("any other InvalidArgument says Couldn't fix the day", async () => {
    const s = setup({
      fixDay: async () => {
        throw new ConnectError("invalid stop ID", Code.InvalidArgument);
      },
    });
    s.fix.tap("running_late");
    await settle();
    expect(s.fix.phase()).toEqual({ kind: "said", text: FIX_COPY.failed });
  });

  it("Aborted: the server's sentence, not 'Nothing was changed'", async () => {
    const s = setup({
      fixDay: async () => {
        throw new ConnectError("Still on it: one fix at a time.", Code.Aborted);
      },
    });
    s.fix.tap("raining");
    await settle();
    expect(s.fix.phase()).toEqual({ kind: "said", text: "Still on it: one fix at a time." });
  });

  it("Aborted with no message: the still-working line, never the failed one", async () => {
    const s = setup({
      fixDay: async () => {
        throw new ConnectError("", Code.Aborted);
      },
    });
    s.fix.tap("raining");
    await settle();
    expect(s.fix.phase()).toEqual({ kind: "said", text: ABORTED_FALLBACK });
    expect(ABORTED_FALLBACK).toBe("Still working on your last message. Try again in a moment.");
    expect(ABORTED_FALLBACK).not.toBe(FIX_COPY.failed);
  });

  it("anything else says Couldn't fix the day", async () => {
    const s = setup({
      fixDay: async () => {
        throw new Error("network down");
      },
    });
    s.fix.tap("raining");
    await settle();
    expect(s.fix.phase()).toEqual({ kind: "said", text: FIX_COPY.failed });
  });
});

describe("createFixDay: taps", () => {
  it("a second tap while working makes no second call", async () => {
    let release!: (r: FixDayResponse) => void;
    const s = setup({ fixDay: () => new Promise((r) => (release = r)) });
    s.fix.tap("raining");
    s.fix.tap("raining");
    s.fix.tap("cut_one");
    await settle();
    s.fix.tap("raining");
    await settle();
    expect(s.fixDay).toHaveBeenCalledTimes(1);
    release(nothing());
    await settle();
    expect(s.fix.phase().kind).toBe("said");
  });

  it("offline: a tap sends nothing", async () => {
    const s = setup({ online: false });
    s.fix.tap("raining");
    s.fix.tap("closed");
    await settle();
    expect(s.fixDay).not.toHaveBeenCalled();
    expect(s.hostFlush).not.toHaveBeenCalled();
    expect(s.fix.phase()).toEqual({ kind: "idle" });
  });

  it("closed opens the picker with today's OPEN stops and the next preselected", async () => {
    const s = setup({
      stops: [stop("s1", 0, 8 * 60, "done"), stop("s2", 1, 10 * 60), stop("s3", 2, 7 * 60)],
    });
    s.fix.tap("closed");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s2" });
    expect(s.fix.chosen()).toBe("closed");
    expect(s.fix.openStops().map((x) => x.id)).toEqual(["s2", "s3"]);
    expect(s.fixDay).not.toHaveBeenCalled();

    s.fix.pick("s3");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s3" });
    s.fix.confirm();
    await settle();
    expect(s.fixDay).toHaveBeenCalledTimes(1);
    expect(s.fixDay.mock.calls[0][0]).toMatchObject({ chip: "closed", stopId: "s3" });
  });

  it("a pick and a confirm in the same frame send the picked stop", async () => {
    const s = setup();
    s.fix.tap("closed");
    s.fix.pick("s3");
    s.fix.confirm();
    await settle();
    expect(s.fixDay.mock.calls[0][0].stopId).toBe("s3");
  });

  it("cancel closes the picker and sends nothing", async () => {
    const s = setup();
    s.fix.tap("closed");
    flush();
    s.fix.cancel();
    await settle();
    expect(s.fix.phase()).toEqual({ kind: "idle" });
    expect(s.fix.chosen()).toBeUndefined();
    expect(s.fixDay).not.toHaveBeenCalled();
  });

  it("closed with no OPEN stop sends no stop", async () => {
    const s = setup({ stops: [stop("s1", 0, 9 * 60, "done"), stop("s2", 1, 10 * 60, "skipped")] });
    s.fix.tap("closed");
    flush();
    expect(s.fix.phase().kind).not.toBe("picking");
    await settle();
    expect(s.fixDay).toHaveBeenCalledTimes(1);
    expect(s.fixDay.mock.calls[0][0].stopId).toBeUndefined();
  });

  it("a preset never calls FixDay; a closed preset on a stop no longer OPEN preselects the next OPEN stop", async () => {
    const s = setup({
      stops: [stop("s1", 0, 8 * 60, "skipped"), stop("s2", 1, 10 * 60), stop("s3", 2, 12 * 60)],
    });
    s.fix.preset("closed", "s1");
    await settle();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s2" });
    expect(s.fix.chosen()).toBe("closed");
    expect(s.fixDay).not.toHaveBeenCalled();

    const t = setup();
    t.fix.preset("closed", "s3");
    flush();
    expect(t.fix.phase()).toEqual({ kind: "picking", stopId: "s3" });

    const u = setup();
    u.fix.preset("raining");
    await settle();
    expect(u.fix.chosen()).toBe("raining");
    expect(u.fix.phase()).toEqual({ kind: "idle" });
    expect(u.fixDay).not.toHaveBeenCalled();
  });

  it("a repeated preset (a remounted host) never replaces the result row", async () => {
    const s = setup();
    s.fix.preset("closed", "s2");
    flush();
    s.fix.confirm();
    await settle();
    expect(s.fix.phase().kind).toBe("done");
    s.fix.preset("closed", "s2");
    flush();
    expect(s.fix.phase().kind).toBe("done");
  });

  it("dismiss clears the row", async () => {
    const s = setup({ fixDay: async () => nothing() });
    s.fix.tap("raining");
    await settle();
    s.fix.dismiss();
    flush();
    expect(s.fix.phase()).toEqual({ kind: "idle" });
    expect(s.fix.chosen()).toBeUndefined();
  });
});

describe("createFixDay: the co-planner", () => {
  it("a co-planner's tap is a suggestion: no flush, no position, no FixDay", async () => {
    const s = setup({ role: "co_planner" });
    s.fix.tap("raining");
    await settle();
    expect(s.hostFlush).not.toHaveBeenCalled();
    expect(s.position).not.toHaveBeenCalled();
    expect(s.fixDay).not.toHaveBeenCalled();
    expect(s.propose).toHaveBeenCalledTimes(1);
    expect(s.propose.mock.calls[0][0]).toEqual({
      tripId: "t1",
      baseVersion: 4n,
      change: { kind: "fixDay", dayId: "d1", chip: "raining" },
    });
    expect(s.apply).not.toHaveBeenCalled();
    expect(s.fix.phase()).toEqual({ kind: "said", text: FIX_COPY.sent });
  });

  it("a co-planner's closed goes through the picker and names the stop", async () => {
    const s = setup({ role: "co_planner" });
    s.fix.tap("closed");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s1" });
    s.fix.pick("s2");
    flush();
    s.fix.confirm();
    await settle();
    expect(s.propose.mock.calls[0][0].change).toEqual({
      kind: "fixDay",
      dayId: "d1",
      chip: "closed",
      stopId: "s2",
    });
    expect(s.position).not.toHaveBeenCalled();
  });
});

describe("createFixDay: analytics", () => {
  it("analytics carry the reason, role, outcome and count only", async () => {
    const s = setup({
      fixDay: async () => applied([{ stopId: "s1", why: "Shut by then." }]),
    });
    s.fix.tap("running_late");
    await settle();
    expect(s.track.mock.calls).toEqual([
      ["fix_day_tapped", { reason: "running_late", role: "owner" }],
      ["fix_day_finished", { reason: "running_late", outcome: "applied", changes: 1 }],
    ]);

    const outcomes: [string, () => Promise<FixDayResponse>, FixRole?][] = [
      ["nothing", async () => nothing()],
      [
        "cap",
        async () => {
          throw new ConnectError(
            "",
            Code.ResourceExhausted,
            new Headers({ [QUOTA_REASON_HEADER]: "edit_daily_limit" }),
          );
        },
      ],
      [
        "conflict",
        async () => {
          throw conflict();
        },
      ],
      [
        "off",
        async () => {
          throw new ConnectError("", Code.Unimplemented);
        },
      ],
      [
        "refused",
        async () => {
          throw new ConnectError("fixes are for today only", Code.InvalidArgument);
        },
      ],
      [
        "refused",
        async () => {
          throw new ConnectError("busy", Code.Aborted);
        },
      ],
      [
        "failed",
        async () => {
          throw new Error("x");
        },
      ],
      ["sent", async () => nothing(), "co_planner"],
    ];
    for (const [outcome, fixDay, role] of outcomes) {
      const t = setup({ fixDay, role });
      t.fix.tap("raining");
      await settle();
      expect(t.track).toHaveBeenLastCalledWith("fix_day_finished", {
        reason: "raining",
        outcome,
        changes: 0,
      });
      for (const [, props] of t.track.mock.calls) {
        expect(
          Object.keys(props ?? {}).every((k) =>
            ["reason", "role", "outcome", "changes"].includes(k),
          ),
        ).toBe(true);
      }
    }
  });
});

describe("createFixDay: the picker follows OPEN stops", () => {
  it("a preselected stop ticked done while the picker is open is not sent; the next OPEN one is", async () => {
    const s = setup();
    s.fix.tap("closed");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s1" });
    s.setTrip(ticked(openDay, "s1"));
    flush();
    expect(s.fix.pickedStop()).toBe("s2");
    s.fix.confirm();
    await settle();
    expect(s.fixDay).toHaveBeenCalledTimes(1);
    expect(s.fixDay.mock.calls[0][0].stopId).toBe("s2");
  });

  it("ticking the last OPEN stop closes the picker, and Fix it sends nothing", async () => {
    const one = [stop("s1", 0, 9 * 60, "done"), stop("s2", 1, 11 * 60)];
    const s = setup({ stops: one });
    s.fix.tap("closed");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s2" });
    s.setTrip(ticked(one, "s2"));
    flush();
    expect(s.fix.phase()).toEqual({ kind: "idle" });
    expect(s.fix.chosen()).toBeUndefined();
    s.fix.confirm();
    await settle();
    expect(s.fixDay).not.toHaveBeenCalled();
  });

  it("a confirm in the same frame as the last tick sends nothing", async () => {
    const one = [stop("s2", 1, 11 * 60)];
    const s = setup({ stops: one });
    s.fix.tap("closed");
    flush();
    s.setTrip(ticked(one, "s2"));
    flush();
    s.fix.confirm();
    await settle();
    expect(s.fixDay).not.toHaveBeenCalled();
  });
});

describe("createFixDay: a fix's result survives a host error", () => {
  it("apply throwing after the server applied the fix still ends on the result row", async () => {
    const s = setup({
      apply: () => {
        throw new Error("host broke");
      },
    });
    s.fix.tap("raining");
    await settle();
    expect(s.fix.phase().kind).toBe("done");
    expect(s.fix.phase()).not.toEqual({ kind: "said", text: FIX_COPY.failed });
    expect(s.track).toHaveBeenLastCalledWith("fix_day_finished", {
      reason: "raining",
      outcome: "applied",
      changes: 0,
    });
  });

  it("dropTicks throwing still applies and ends on the result row", async () => {
    const s = setup({
      dropTicks: () => {
        throw new Error("ticks broke");
      },
    });
    s.fix.tap("raining");
    await settle();
    expect(s.apply).toHaveBeenCalledTimes(1);
    expect(s.fix.phase().kind).toBe("done");
  });
});

describe("createFixDay: a new trip or day starts fresh", () => {
  it("a new day clears yesterday's result row", async () => {
    const s = setup();
    s.fix.tap("raining");
    await settle();
    expect(s.fix.phase().kind).toBe("done");
    s.setDayId("d2");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "idle" });
    expect(s.fix.chosen()).toBeUndefined();
  });

  it("a new trip forgets the last preset, so the same link applies again", () => {
    const s = setup();
    s.fix.preset("closed", "s2");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s2" });
    s.setTrip({ ...makeTrip(openDay), id: "t2" });
    flush();
    expect(s.fix.phase()).toEqual({ kind: "idle" });
    s.fix.preset("closed", "s2");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s2" });
  });

  it("a new version of the same trip keeps the result row", async () => {
    const s = setup();
    s.fix.tap("raining");
    await settle();
    s.setTrip(makeTrip(openDay, 9n));
    flush();
    expect(s.fix.phase().kind).toBe("done");
  });

  it("a run in flight for the old day does not write into the new one", async () => {
    let release!: (r: FixDayResponse) => void;
    const s = setup({ fixDay: () => new Promise((r) => (release = r)) });
    s.fix.tap("raining");
    flush();
    expect(s.fix.busy()).toBe(true);
    s.setDayId("d2");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "idle" });
    expect(s.fix.busy()).toBe(false);
    await settle();
    release(nothing());
    await settle();
    expect(s.fix.phase()).toEqual({ kind: "idle" });
    // The new day takes taps straight away.
    s.fix.tap("cut_one");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "working", chip: "cut_one" });
  });
});

describe("createFixDay: presets after a cancel, a dismiss or a run", () => {
  it("the same link works again after a cancel", () => {
    const s = setup();
    s.fix.preset("closed", "s2");
    flush();
    s.fix.cancel();
    flush();
    expect(s.fix.phase()).toEqual({ kind: "idle" });
    s.fix.preset("closed", "s2");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s2" });
  });

  it("the same link works again after a dismiss", async () => {
    const s = setup();
    s.fix.preset("raining");
    flush();
    s.fix.tap("raining");
    await settle();
    s.fix.dismiss();
    flush();
    s.fix.preset("raining");
    flush();
    expect(s.fix.chosen()).toBe("raining");
  });

  it("a preset while a run is in flight is ignored, and not remembered", async () => {
    let release!: (r: FixDayResponse) => void;
    const s = setup({ fixDay: () => new Promise((r) => (release = r)) });
    s.fix.tap("raining");
    flush();
    s.fix.preset("closed", "s2");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "working", chip: "raining" });
    await settle();
    release(applied());
    await settle();
    expect(s.fix.phase().kind).toBe("done");
    // Not remembered: following the link again opens the picker.
    s.fix.preset("closed", "s2");
    flush();
    expect(s.fix.phase()).toEqual({ kind: "picking", stopId: "s2" });
  });
});

describe("createFixDay: no role, no run", () => {
  it("with no role a tap, a confirm and a preset do nothing; the role never falls back", async () => {
    const fixDay = vi.fn(async (_i: FixDayInput) => applied());
    const propose = vi.fn(async () => ({}));
    let fix!: ReturnType<typeof createFixDay>;
    createRoot((d) => {
      disposers.push(d);
      fix = createFixDay({
        trip: () => makeTrip(openDay),
        dayId: () => "d1",
        role: () => undefined,
        online: () => true,
        deps: () => ({ fixDay, fetchTrip: vi.fn(), propose }),
        position: async () => undefined,
        apply: vi.fn(),
        switchedOff: () => false,
        track: vi.fn(),
        now: () => NOW,
      });
    });
    fix.tap("raining");
    fix.tap("closed");
    fix.preset("closed", "s2");
    await settle();
    fix.confirm();
    await settle();
    expect(fixDay).not.toHaveBeenCalled();
    expect(propose).not.toHaveBeenCalled();
    expect(fix.phase()).toEqual({ kind: "idle" });
  });
});
