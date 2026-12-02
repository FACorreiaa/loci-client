import { describe, expect, it, vi } from "vite-plus/test";
vi.mock("../connect-transport", () => ({ transport: {} }));
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import { TripDraftSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { mapTrip, toProtoTrip } from "./trips";

const proto = (init: Record<string, unknown> = {}) =>
  create(TripDraftSchema, {
    id: "t1",
    title: "Lisbon",
    version: 1n,
    days: [{ id: "d1", dayNumber: 1, stops: [{ id: "s1", name: "Stop" }] }],
    ...init,
  });

describe("trip tracking fields", () => {
  it("mapTrip maps savedAt to an ISO string and leaves it undefined on a draft", () => {
    const kept = mapTrip(proto({ savedAt: timestampFromDate(new Date("2026-12-01T10:00:00Z")) }));
    expect(kept.savedAt).toBe("2026-12-01T10:00:00.000Z");
    expect(mapTrip(proto()).savedAt).toBeUndefined();
  });

  it("mapTrip maps userNote separately from notes", () => {
    const stop = mapTrip(
      proto({
        days: [
          {
            id: "d1",
            dayNumber: 1,
            stops: [{ id: "s1", name: "Stop", notes: "Why: views", userNote: "Book ahead" }],
          },
        ],
      }),
    ).days[0].stops[0];
    expect(stop.notes).toBe("Why: views");
    expect(stop.userNote).toBe("Book ahead");
    expect(mapTrip(proto()).days[0].stops[0].userNote).toBeUndefined();
  });

  it("toProtoTrip does not send savedAt but carries userNote", () => {
    const trip = mapTrip(
      proto({
        savedAt: timestampFromDate(new Date("2026-12-01T10:00:00Z")),
        days: [{ id: "d1", dayNumber: 1, stops: [{ id: "s1", name: "Stop", userNote: "Hi" }] }],
      }),
    );
    expect(trip.savedAt).toBeDefined();
    const out = toProtoTrip(trip);
    expect(out.savedAt).toBeUndefined();
    expect(out.days[0].stops[0].userNote).toBe("Hi");
  });
});
