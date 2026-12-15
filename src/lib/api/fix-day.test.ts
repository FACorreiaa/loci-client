import { describe, expect, it, vi } from "vite-plus/test";
vi.mock("../connect-transport", () => ({ transport: {} }));
import { FixReason } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { fixDayRequest, fixReasonOf, fixStopId, type FixDayInput } from "./fix-day";

const base: FixDayInput = {
  tripId: "t1",
  dayId: "d1",
  chip: "running_late",
  baseVersion: 4n,
  requestId: "r1",
};

describe("fixDayRequest", () => {
  it("always carries the device zone", () =>
    expect(fixDayRequest(base).timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone));
  it("has no latitude or longitude when no position is given", () => {
    const req = fixDayRequest(base);
    expect(req.latitude).toBeUndefined();
    expect(req.longitude).toBeUndefined();
  });
  it("carries the position when one is given", () =>
    expect(fixDayRequest({ ...base, position: { latitude: 38.7, longitude: -9.1 } })).toMatchObject(
      { latitude: 38.7, longitude: -9.1 },
    ));
  it("always sends the day, base version and request id", () =>
    expect(fixDayRequest(base)).toMatchObject({
      tripId: "t1",
      dayId: "d1",
      baseVersion: 4n,
      requestId: "r1",
    }));
  it("maps each chip to its reason", () => {
    expect(fixReasonOf("running_late")).toBe(FixReason.RUNNING_LATE);
    expect(fixReasonOf("raining")).toBe(FixReason.RAINING);
    expect(fixReasonOf("closed")).toBe(FixReason.CLOSED);
    expect(fixReasonOf("cut_one")).toBe(FixReason.CUT_ONE);
  });
  it("sends a stop only for closed", () => {
    expect(fixDayRequest({ ...base, chip: "cut_one", stopId: "s1" }).stopId).toBeUndefined();
    expect(fixDayRequest({ ...base, chip: "closed", stopId: "s1" }).stopId).toBe("s1");
    expect(fixDayRequest({ ...base, chip: "closed" }).stopId).toBeUndefined();
  });
});

describe("fixStopId", () => {
  it("returns the stop only for closed", () => {
    expect(fixStopId("closed", "s1")).toBe("s1");
    expect(fixStopId("running_late", "s1")).toBeUndefined();
    expect(fixStopId("raining", "s1")).toBeUndefined();
    expect(fixStopId("cut_one", "s1")).toBeUndefined();
  });
  it("never returns an empty id", () => {
    expect(fixStopId("closed", undefined)).toBeUndefined();
    expect(fixStopId("closed", "")).toBeUndefined();
  });
});
