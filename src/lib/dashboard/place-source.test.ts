import { describe, expect, it } from "vite-plus/test";
import type { Trip } from "~/lib/api/trips";
import { TripPace } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { countryCodeOf, pickPlaceSource, validCityId } from "./place-source";

const ID_A = "0b7c6f9e-2a51-4c3e-9d1a-5f0e3b2c1a90";
const ID_B = "7d1e0c2b-9a44-4f6e-8b3a-1c2d3e4f5a6b";

const trip = (over: Partial<Trip> = {}): Trip => ({
  id: "t",
  userId: "u",
  cityName: "Porto",
  cityId: ID_A,
  title: "Porto",
  constraints: { pace: TripPace.UNSPECIFIED, interests: [] },
  stays: [],
  flights: [],
  days: [{ id: "d1", dayNumber: 1, date: "2026-12-16", stops: [] }],
  version: 0n,
  createdAt: "",
  updatedAt: "",
  ...over,
});

const none = { device: null, today: undefined, next: undefined, profile: undefined };

describe("pickPlaceSource", () => {
  it("is none with nothing to go on: never a stand-in city", () => {
    expect(pickPlaceSource(none)).toEqual({ kind: "none" });
    expect(pickPlaceSource({ ...none, profile: { city: "  ", country: "PT" } })).toEqual({
      kind: "none",
    });
  });

  it("prefers the device, rounded to about a kilometre", () => {
    const src = pickPlaceSource({
      ...none,
      device: { latitude: 38.72231, longitude: -9.13931 },
      profile: { city: "Oslo" },
      today: { trip: trip(), day: trip().days[0] },
    });
    expect(src).toEqual({ kind: "device", key: "38.72,-9.14", latitude: 38.72, longitude: -9.14 });
  });

  it("uses today's day city on a multi-city trip, by id", () => {
    const t = trip();
    const day = { ...t.days[0], cityName: "Braga", cityId: ID_B };
    expect(pickPlaceSource({ ...none, today: { trip: t, day } })).toMatchObject({
      kind: "trip",
      cityId: ID_B,
      cityName: "Braga",
    });
  });

  it("falls back to the trip's city, and to the name when the id is not a UUID", () => {
    const t = trip({ cityId: "42" });
    expect(pickPlaceSource({ ...none, today: { trip: t, day: t.days[0] } })).toEqual({
      kind: "trip",
      key: "name:porto",
      cityId: undefined,
      cityName: "Porto",
    });
  });

  it("takes an upcoming trip, but not merely the latest kept one", () => {
    const t = trip();
    expect(pickPlaceSource({ ...none, next: { trip: t, kind: "upcoming" } })).toMatchObject({
      kind: "trip",
      cityId: ID_A,
    });
    expect(
      pickPlaceSource({
        ...none,
        next: { trip: t, kind: "latest-kept" },
        profile: { city: "Oslo" },
      }),
    ).toMatchObject({ kind: "profile", cityName: "Oslo" });
  });

  it("sends the profile country only when it is a two-letter code", () => {
    expect(pickPlaceSource({ ...none, profile: { city: "Paris", country: "fr" } })).toEqual({
      kind: "profile",
      key: "name:paris|FR",
      cityName: "Paris",
      countryCode: "FR",
    });
    expect(pickPlaceSource({ ...none, profile: { city: "Paris", country: "France" } })).toEqual({
      kind: "profile",
      key: "name:paris|",
      cityName: "Paris",
      countryCode: undefined,
    });
  });
});

describe("validators", () => {
  it("keeps only what the contract accepts", () => {
    expect(validCityId(ID_A.toUpperCase())).toBe(ID_A);
    expect(validCityId("lisbon")).toBeUndefined();
    expect(countryCodeOf(" pt ")).toBe("PT");
    expect(countryCodeOf("P1")).toBeUndefined();
  });
});
