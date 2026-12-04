import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@/lib/api", () => ({ chatService: { streamChat: vi.fn() } }));
vi.mock("@/lib/connect-transport", () => ({
  refreshSession: vi.fn(async () => false),
  transport: {},
}));
vi.mock("~/lib/analytics", () => ({ capture: vi.fn() }));

import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { TripEditPayloadSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { EDIT_FAILED_MESSAGE, stopLine, toTripEditView, unresolvedLine } from "./trip-edit";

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
