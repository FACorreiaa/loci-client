import { describe, expect, it } from "vite-plus/test";
import { toTripPoi } from "./to-trip-poi";

describe("toTripPoi", () => {
  it("maps each surface's item shape", () => {
    // ResultsList / nearme: a detailed POI.
    expect(
      toTripPoi({
        id: "p1",
        name: "Time Out Market",
        category: "food",
        city: "Lisbon",
        latitude: 38.7,
        longitude: -9.14,
        description_poi: "Food hall",
      }),
    ).toMatchObject({
      id: "p1",
      name: "Time Out Market",
      latitude: 38.7,
      description_poi: "Food hall",
    });
    // PlaceDetail: a place summary with a plain description.
    expect(
      toTripPoi({
        id: "p2",
        name: "Alfama",
        latitude: 38.71,
        longitude: -9.13,
        description: "Old town",
      }),
    ).toMatchObject({ id: "p2", category: "", description: "Old town" });
    // ItineraryResults / DetailedItemModal: an enriched stop.
    expect(
      toTripPoi({ id: "p3", name: "Belem Tower", latitude: 38.69, longitude: -9.21 }),
    ).toMatchObject({ id: "p3", name: "Belem Tower" });
  });

  it("returns undefined without coordinates", () => {
    expect(toTripPoi({ id: "p", name: "No pin" })).toBeUndefined();
    expect(toTripPoi({ id: "p", name: "Half", latitude: 1 })).toBeUndefined();
    expect(toTripPoi({ id: "p", name: "NaN", latitude: NaN, longitude: 2 })).toBeUndefined();
  });

  it("returns undefined without an id", () => {
    expect(toTripPoi({ name: "Belem Tower", latitude: 38.69, longitude: -9.21 })).toBeUndefined();
    expect(
      toTripPoi({ id: "", name: "Belem Tower", latitude: 38.69, longitude: -9.21 }),
    ).toBeUndefined();
  });

  it("returns undefined without a name or an object", () => {
    expect(toTripPoi({ latitude: 1, longitude: 2 })).toBeUndefined();
    expect(toTripPoi({ name: " ", latitude: 1, longitude: 2 })).toBeUndefined();
    expect(toTripPoi(null)).toBeUndefined();
    expect(toTripPoi("x")).toBeUndefined();
  });
});
