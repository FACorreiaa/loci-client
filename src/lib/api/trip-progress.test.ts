import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../connect-transport", () => ({ transport: {} }));

import { completeDayRequest, markSeenRequest } from "./trip-progress";

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe("trip progress requests", () => {
  it("MarkSeenStops carries the ids shown and the device zone", () =>
    expect(markSeenRequest({ tripId: "t1", stopIds: ["s1", "s2"] })).toMatchObject({
      tripId: "t1",
      stopIds: ["s1", "s2"],
      timezone: zone,
    }));
  it("CompleteTripDay carries the day, its done count and the device zone", () =>
    expect(completeDayRequest({ tripId: "t1", dayId: "d1", stopsDone: 3 })).toMatchObject({
      tripId: "t1",
      dayId: "d1",
      stopsDone: 3,
      timezone: zone,
    }));
});
