import { describe, expect, it } from "vite-plus/test";
import { TripPace } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import type { Trip } from "~/lib/api/trips";
import { fixChipsFor, fixRole, isFixDay } from "./eligible";

// Tuesday 20 Oct 2026, 10:00 local.
const today = new Date(2026, 9, 20, 10, 0);

const makeTrip = (over: Partial<Trip> = {}, travelDay = false): Trip => ({
  id: "t1",
  userId: "u",
  cityName: "Lisbon",
  title: "Lisbon",
  constraints: { pace: TripPace.UNSPECIFIED, interests: [] },
  stays: [],
  flights: [],
  days: [
    { id: "d1", dayNumber: 1, date: "2026-10-20", stops: [], travelDay },
    { id: "d2", dayNumber: 2, date: "2026-10-21", stops: [] },
  ],
  version: 1n,
  createdAt: "",
  updatedAt: "",
  ...over,
});

const someone = { id: "o1", username: "ana", displayName: "Ana" } as Trip["owner"];

describe("fixChipsFor", () => {
  it("the owner gets chips on today's day only", () => {
    const trip = makeTrip();
    expect(fixChipsFor(trip, "d1", today)).toBe("owner");
    expect(fixChipsFor(trip, "d2", today)).toBeUndefined();
  });

  it("a travel day gets no chips", () => {
    expect(fixChipsFor(makeTrip({}, true), "d1", today)).toBeUndefined();
    expect(isFixDay(makeTrip({}, true), "d1", today)).toBe(false);
  });

  it("a trip that does not cover today gets no chips", () => {
    expect(fixChipsFor(makeTrip(), "d1", new Date(2026, 9, 22, 10, 0))).toBeUndefined();
  });

  it("a co-planner gets suggestion chips; a viewer none", () => {
    expect(fixChipsFor(makeTrip({ owner: someone, viewerRole: "co_planner" }), "d1", today)).toBe(
      "co_planner",
    );
    expect(
      fixChipsFor(makeTrip({ owner: someone, viewerRole: "viewer" }), "d1", today),
    ).toBeUndefined();
  });
});

describe("fixRole", () => {
  it("is the owner only with no owner set and an owner (or no) role", () => {
    expect(fixRole({})).toBe("owner");
    expect(fixRole({ viewerRole: "owner" })).toBe("owner");
    // An owner set means someone else's trip, whatever the role says.
    expect(fixRole({ owner: someone, viewerRole: "owner" })).toBeUndefined();
    expect(fixRole({ owner: someone })).toBeUndefined();
  });
});
