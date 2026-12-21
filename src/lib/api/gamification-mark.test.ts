import { describe, expect, it, vi } from "vite-plus/test";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { TripStopStatus } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";

vi.mock("../connect-transport", () => ({ transport: {} }));

const { markStopRequest } = await import("./gamification");

const base = { tripId: "t1", dayId: "d1", stopId: "s1", mark: "done" as const };

describe("markStopRequest", () => {
  it("carries the time the tick was made", () =>
    expect(
      timestampDate(markStopRequest({ ...base, markedAt: 1_700_000_000_000 }).markedAt!).getTime(),
    ).toBe(1_700_000_000_000));
  it("leaves it out when there is none", () =>
    expect(markStopRequest(base).markedAt).toBeUndefined());
  it("still carries the day, the stop, the status and the device zone", () =>
    expect(markStopRequest(base)).toMatchObject({
      tripId: "t1",
      dayId: "d1",
      stopId: "s1",
      status: TripStopStatus.DONE,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }));
});
