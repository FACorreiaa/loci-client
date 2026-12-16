import { describe, expect, it } from "vite-plus/test";
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import {
  CityPhotoSchema,
  CurrentConditionsSchema,
  ForecastDaySchema,
  HerePlaceSchema,
  PlaceBriefSchema,
  ResolvedCitySchema,
  WeatherAttributionSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/localcontext/localcontext_pb.js";
import {
  placeBriefKey,
  placeBriefRequest,
  placeHighlightsRequest,
  toPlaceBrief,
} from "./placeBrief";

const ID = "0b7c6f9e-2a51-4c3e-9d1a-5f0e3b2c1a90";

const photo = (over = {}) =>
  create(CityPhotoSchema, {
    blurredUrl: "https://media.example/city-hero/x.jpg",
    dominantColor: "#3a4b5c",
    width: 64,
    height: 40,
    author: "Jane Doe",
    licence: "CC BY-SA 4.0",
    sourceUrl: "https://commons.example/File:X",
    modified: true,
    ...over,
  });

describe("toPlaceBrief", () => {
  it("maps every part", () => {
    const d = toPlaceBrief(
      create(PlaceBriefSchema, {
        place: create(HerePlaceSchema, {
          locality: "Lisboa",
          region: "Lisbon",
          countryName: "Portugal",
        }),
        city: create(ResolvedCitySchema, {
          id: ID,
          name: "Lisbon",
          countryCode: "PT",
          latitude: 38.72,
          longitude: -9.14,
          timeZone: "Europe/Lisbon",
        }),
        current: create(CurrentConditionsSchema, {
          tempC: 16.4,
          condition: "Clear",
          isDaylight: true,
        }),
        daily: [
          create(ForecastDaySchema, {
            date: timestampFromDate(new Date("2026-12-16T00:00:00Z")),
            highC: 17,
            lowC: 9,
            condition: "Rain",
            precipProb: 0.4,
          }),
        ],
        attribution: create(WeatherAttributionSchema, {
          serviceName: "OpenWeather",
          legalUrl: "https://openweathermap.org",
        }),
        photo: photo(),
        weatherIsEstimated: false,
      }),
    );
    expect(d.city).toEqual({
      id: ID,
      name: "Lisbon",
      countryCode: "PT",
      latitude: 38.72,
      longitude: -9.14,
      timeZone: "Europe/Lisbon",
    });
    expect(d.region).toBe("Lisbon");
    expect(d.current?.tempC).toBe(16.4);
    expect(d.daily[0]).toMatchObject({ date: "2026-12-16T00:00:00.000Z", precipProb: 0.4 });
    expect(d.attribution?.serviceName).toBe("OpenWeather");
    expect(d.photo?.dominantColor).toBe("#3a4b5c");
  });

  it("leaves out what cannot be shown", () => {
    const d = toPlaceBrief(
      create(PlaceBriefSchema, {
        place: create(HerePlaceSchema, { locality: "Somewhere", countryCode: "NO" }),
        photo: photo({ author: "" }),
        weatherIsEstimated: true,
      }),
    );
    expect(d.current).toBeUndefined();
    expect(d.attribution).toBeUndefined();
    // No credit, no photo.
    expect(d.photo).toBeUndefined();
    expect(d.city).toMatchObject({ id: "", name: "Somewhere", countryCode: "NO", timeZone: "" });
    expect(d.estimated).toBe(true);
  });

  it("drops a colour that is not #RRGGBB rather than painting it", () => {
    const d = toPlaceBrief(
      create(PlaceBriefSchema, { photo: photo({ dominantColor: "red;background:url(x)" }) }),
    );
    expect(d.photo?.dominantColor).toBe("");
  });
});

describe("requests", () => {
  it("asks by device without a country", () => {
    const r = placeBriefRequest(
      { kind: "device", key: "38.72,-9.14", latitude: 38.72, longitude: -9.14 },
      "Europe/Lisbon",
    );
    expect(r.where.case).toBe("device");
    expect(r.countryCode).toBeUndefined();
    expect(r.deviceTimeZone).toBe("Europe/Lisbon");
  });

  it("asks by city id when there is one, else by name with its country", () => {
    expect(
      placeBriefRequest({ kind: "trip", key: ID, cityId: ID, cityName: "Lisbon" }, undefined).where,
    ).toEqual({ case: "cityId", value: ID });
    const byName = placeBriefRequest(
      { kind: "profile", key: "name:paris|FR", cityName: "Paris", countryCode: "FR" },
      undefined,
    );
    expect(byName.where).toEqual({ case: "cityName", value: "Paris" });
    expect(byName.countryCode).toBe("FR");
  });

  it("keys by tier and place", () => {
    expect(placeBriefKey({ kind: "none" })).toEqual(["placeBrief", "none"]);
    expect(placeBriefKey({ kind: "trip", key: ID, cityId: ID, cityName: "Lisbon" })).toEqual([
      "placeBrief",
      "trip",
      ID,
    ]);
  });

  it("asks highlights by city id, within the contract's limit", () => {
    const r = placeHighlightsRequest(ID);
    expect(r.where).toEqual({ case: "cityId", value: ID });
    expect(r.limit).toBeLessThanOrEqual(12);
  });
});
