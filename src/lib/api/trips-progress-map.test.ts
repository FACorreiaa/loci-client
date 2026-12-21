import { describe, expect, it, vi } from "vite-plus/test";
vi.mock("../connect-transport", () => ({ transport: {} }));
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  TripDraftSchema,
  TripStopStatus,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { mapTrip } from "./trips";

const at = timestampFromDate(new Date("2026-03-03T10:00:00Z"));

describe("trip progress fields", () => {
  const draft = create(TripDraftSchema, {
    id: "t1",
    finishedAt: at,
    walkVisits: 2,
    days: [
      {
        id: "d1",
        dayNumber: 1,
        stops: [
          { id: "s1", name: "A", status: TripStopStatus.DONE, statusAt: at, fromHistory: true },
          { id: "s2", name: "B" },
        ],
      },
    ],
  });

  it("reads the finish, the visits and each stop's tick time", () => {
    const t = mapTrip(draft);
    expect(t.finishedAt).toBe("2026-03-03T10:00:00.000Z");
    expect(t.walkVisits).toBe(2);
    expect(t.days[0].stops[0]).toMatchObject({
      statusAt: "2026-03-03T10:00:00.000Z",
      fromHistory: true,
    });
  });

  it("leaves them out when the server sent none", () => {
    const t = mapTrip(
      create(TripDraftSchema, {
        id: "t2",
        days: [{ id: "d1", dayNumber: 1, stops: [{ id: "s2", name: "B" }] }],
      }),
    );
    expect(t.finishedAt).toBeUndefined();
    expect(t.walkVisits).toBeUndefined();
    expect(t.days[0].stops[0].statusAt).toBeUndefined();
    expect(t.days[0].stops[0].fromHistory).toBeUndefined();
  });
});
