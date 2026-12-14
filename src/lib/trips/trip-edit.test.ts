import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@/lib/api", () => ({ chatService: { streamChat: vi.fn() } }));
vi.mock("@/lib/connect-transport", () => ({
  refreshSession: vi.fn(async () => false),
  transport: {},
}));
vi.mock("~/lib/analytics", () => ({ capture: vi.fn() }));

import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { TripEditPayloadSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import {
  FixChangeKind,
  FixDayResponseSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import {
  EDIT_FAILED_MESSAGE,
  fixDayView,
  stopLine,
  toTripEditView,
  unresolvedLine,
} from "./trip-edit";

const lisbon = {
  id: "t1",
  title: "Lisbon · 3 days",
  version: 4n,
  days: [
    { id: "d1", dayNumber: 1, stops: [{ id: "s1", name: "Time Out Market" }] },
    { id: "d2", dayNumber: 2, stops: [{ id: "s2", name: "LX Factory" }] },
  ],
};
const payload = (v: MessageInitShape<typeof TripEditPayloadSchema>) =>
  create(TripEditPayloadSchema, { tripId: "t1", ...v });

const at = { tripId: "t1", dayId: "d1", key: "r1" };
const fixRes = (v: MessageInitShape<typeof FixDayResponseSchema>) =>
  create(FixDayResponseSchema, { trip: lisbon as never, ...v });

describe("toTripEditView", () => {
  it("failed: versions equal, no summary, nothing unresolved", () => {
    const v = toTripEditView(payload({}), "", "r1");
    expect(v).toMatchObject({
      state: "failed",
      canUndo: false,
      key: "r1",
      summary: EDIT_FAILED_MESSAGE,
    });
  });

  it("not_found: versions equal with places not found", () => {
    const v = toTripEditView(
      payload({
        priorVersion: 3n,
        appliedVersion: 3n,
        unresolved: [{ query: "Pasteis de Belem", cityName: "Lisbon", dayNumber: 2 }],
      }),
      "",
      "r1",
    );
    expect(v.state).toBe("not_found");
    expect(unresolvedLine(v.unresolved[0])).toBe('"Pasteis de Belem" in Lisbon, day 2');
    expect(unresolvedLine({ query: "X", cityName: "", dayNumber: 0 })).toBe('"X"');
  });

  it("unchanged: versions equal with a summary only", () => {
    expect(
      toTripEditView(
        payload({
          priorVersion: 3n,
          appliedVersion: 3n,
          summary: "Time Out Market is already on the trip.",
        }),
        "",
        "r1",
      ).state,
    ).toBe("unchanged");
  });

  it("applied: names and days come from the trip", () => {
    const v = toTripEditView(
      payload({
        trip: lisbon,
        priorVersion: 3n,
        appliedVersion: 4n,
        addedStopIds: ["s1", "gone"],
        changedStopIds: ["s2"],
        summary: "Added Time Out Market to day 1.",
      }),
      "",
      "r1",
    );
    expect(v).toMatchObject({ state: "applied", canUndo: true, tripTitle: "Lisbon · 3 days" });
    expect(v.added).toEqual([{ id: "s1", name: "Time Out Market", dayNumber: 1 }]);
    expect(stopLine(v.changed[0])).toBe("LX Factory · Day 2");
  });

  it("a co-planner's edit is never undoable and has no trip", () => {
    const v = toTripEditView(
      payload({ awaitsOwner: true, priorVersion: 3n, appliedVersion: 4n, summary: "Sent." }),
      "",
      "r1",
    );
    expect(v).toMatchObject({ canUndo: false, trip: undefined, summary: "Sent." });
  });

  it("applied with no trip still has the summary", () => {
    expect(
      toTripEditView(
        payload({ priorVersion: 3n, appliedVersion: 4n, summary: "Added one stop." }),
        "",
        "r1",
      ),
    ).toMatchObject({ state: "applied", summary: "Added one stop.", added: [] });
  });

  it("failed: judged by the payload, not by the message the server sends with it", () => {
    const v = toTripEditView(payload({}), EDIT_FAILED_MESSAGE, "r1");
    expect(v).toMatchObject({ state: "failed", canUndo: false, summary: EDIT_FAILED_MESSAGE });
  });

  it("falls back to the message when the payload has no summary", () => {
    const v = toTripEditView(payload({ priorVersion: 3n, appliedVersion: 4n }), "Done.", "r1");
    expect(v.summary).toBe("Done.");
  });
});

describe("fixDayView", () => {
  it("an applied fix maps to applied with its why lines", () => {
    const v = fixDayView(
      fixRes({
        priorVersion: 3n,
        appliedVersion: 4n,
        summary: "Moved two stops.",
        changes: [
          { kind: FixChangeKind.SKIPPED, stopId: "s1", why: "Shut by the time you get there." },
        ],
      }),
      at,
    );
    expect(v).toMatchObject({
      state: "applied",
      fix: true,
      canUndo: true,
      summary: "Moved two stops.",
      key: "r1",
    });
    expect(v.changes).toEqual([
      {
        stopId: "s1",
        kind: "skipped",
        why: "Shut by the time you get there.",
        hoursUnverified: false,
      },
    ]);
    expect(v.changed.map((s) => s.id)).toEqual(["s1"]);
  });

  it("carries the mapped trip and its title, so applying writes the cache", () => {
    const v = fixDayView(fixRes({ priorVersion: 3n, appliedVersion: 4n }), at);
    expect(v.trip?.id).toBe("t1");
    expect(v.trip?.version).toBe(4n);
    expect(v.trip?.days.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(v.tripTitle).toBe("Lisbon · 3 days");
  });

  it("nothing to do keeps the server's words and offers no Undo", () =>
    expect(
      fixDayView(
        fixRes({
          priorVersion: 3n,
          appliedVersion: 3n,
          nothingToDo: true,
          summary: "You're on time. Nothing to fix.",
        }),
        at,
      ),
    ).toMatchObject({
      state: "unchanged",
      canUndo: false,
      summary: "You're on time. Nothing to fix.",
    }));

  it("a replay carries no changes and can still be undone", () =>
    expect(fixDayView(fixRes({ priorVersion: 3n, appliedVersion: 4n }), at)).toMatchObject({
      state: "applied",
      changes: [],
      canUndo: true,
    }));

  it("a replacement is added and tagged when its hours are unknown", () => {
    const v = fixDayView(
      fixRes({
        priorVersion: 3n,
        appliedVersion: 4n,
        trip: {
          ...lisbon,
          days: [
            {
              id: "d1",
              dayNumber: 1,
              stops: [{ id: "s9", name: "Pastelaria" }],
            },
          ],
        },
        changes: [
          {
            kind: FixChangeKind.REPLACED,
            stopId: "s1",
            newStopId: "s9",
            hoursUnverified: true,
            why: "Closed today.",
          },
        ],
      }),
      at,
    );
    expect(v.added.map((s) => s.id)).toEqual(["s9"]);
    expect(v.changes[0]).toMatchObject({
      kind: "replaced",
      newStopId: "s9",
      hoursUnverified: true,
    });
  });

  it("the finish names the fixed day", () =>
    expect(
      fixDayView(
        fixRes({
          priorVersion: 3n,
          appliedVersion: 4n,
          finish: { pointsAwarded: 30, dayFinished: true },
        }),
        at,
      ).finish,
    ).toEqual({ points: 30, dayFinished: true, tripFinished: false, dayId: "d1", dayNumber: 1 }));
});

describe("toTripEditView fixes", () => {
  it("a chat payload with changes is a fix; one without is not", () => {
    expect(
      toTripEditView(
        payload({
          priorVersion: 3n,
          appliedVersion: 4n,
          trip: lisbon,
          changes: [{ stopId: "s2", why: "x" }],
        }),
        "",
        "r1",
      ).fix,
    ).toBe(true);
    expect(
      toTripEditView(payload({ priorVersion: 3n, appliedVersion: 4n, trip: lisbon }), "", "r1").fix,
    ).toBe(false);
  });

  it("a chat payload's finish takes the day of its first change", () =>
    expect(
      toTripEditView(
        payload({
          priorVersion: 3n,
          appliedVersion: 4n,
          trip: lisbon,
          changes: [
            { kind: FixChangeKind.MOVED_DAY, stopId: "s1", why: "x" },
            { kind: FixChangeKind.RETIMED, stopId: "s2", why: "y" },
          ],
          finish: { pointsAwarded: 30, dayFinished: true },
        }),
        "",
        "r1",
      ).finish,
    ).toEqual({ points: 30, dayFinished: true, tripFinished: false, dayId: "d2", dayNumber: 2 }));
});
