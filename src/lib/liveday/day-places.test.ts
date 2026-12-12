import { describe, expect, it } from "vite-plus/test";
import { placesFromCityResponse, placesNear, type DayPlace } from "./day-places";
import type { LiveDay, LiveStop } from "./types";

const at = (latitude: number, longitude = 2.17) => ({ latitude, longitude });

describe("placesFromCityResponse", () => {
  it("takes food, hotels and sights from every list, each place once", () => {
    const got = placesFromCityResponse({
      restaurants: [{ id: "r1", name: "Can Paixano", ...at(41.38) }],
      itinerary_response: {
        restaurants: [{ id: "r1b", name: "can  paixano", ...at(41.38) }],
        bars: [{ id: "b1", name: "Bar Marsella", ...at(41.379), address: "Carrer de Sant Pau" }],
      },
      hotels: [{ id: "h1", name: "Hotel Casa Fuster", ...at(41.398) }],
      points_of_interest: [{ id: "p1", name: "Palau Güell", ...at(41.379) }],
    });
    expect(got.map((p) => [p.name, p.kind])).toEqual([
      ["Can Paixano", "food"],
      ["Bar Marsella", "food"],
      ["Hotel Casa Fuster", "hotel"],
      ["Palau Güell", "sight"],
    ]);
    expect(got[1]).toMatchObject({ id: "b1", poiId: "b1", address: "Carrer de Sant Pau" });
  });

  it("skips places with no name or no position, and keys a place with no id by name", () => {
    const got = placesFromCityResponse({
      restaurants: [
        { id: "", name: "Quimet", ...at(41.37) },
        { id: "x", name: "  ", ...at(41.37) },
        { id: "y", name: "Nowhere", latitude: 0, longitude: 0 },
      ],
    });
    expect(got).toEqual([
      { id: "food:quimet", poiId: undefined, name: "Quimet", kind: "food", position: at(41.37) },
    ]);
  });

  it("has nothing for no answer", () => {
    expect(placesFromCityResponse(undefined)).toEqual([]);
    expect(placesFromCityResponse(null)).toEqual([]);
  });
});

const stop = (id: string, lat: number): LiveStop => ({
  id,
  name: id,
  position: at(lat),
  status: "open",
  locked: false,
  doubtful: false,
});
const day = (stops: LiveStop[], hotel?: LiveDay["hotel"]): LiveDay => ({
  tripId: "t1",
  dayId: "d1",
  stops,
  hotel,
});
const place = (id: string, lat: number, kind: DayPlace["kind"] = "food"): DayPlace => ({
  id,
  name: id,
  kind,
  position: at(lat),
});

describe("placesNear", () => {
  it("keeps places near the day's stops or hotel, nearest first", () => {
    const got = placesNear(
      [
        place("far", 41.5),
        place("by-hotel", 41.3002),
        place("close", 41.381),
        place("closer", 41.3805),
      ],
      day([stop("Sé", 41.38)], { name: "Hotel", position: at(41.3) }),
    );
    expect(got.map((p) => p.id)).toEqual(["by-hotel", "closer", "close"]);
  });

  it("leaves out what is on the day, the hotel, or elsewhere on the trip", () => {
    const got = placesNear(
      [place("Sé", 41.381), place("hotel", 41.381), place("Castelo", 41.381), place("new", 41.381)],
      day([stop("Sé", 41.38)], { name: "Hotel", position: at(41.38) }),
      ["castelo"],
    );
    expect(got.map((p) => p.id)).toEqual(["new"]);
  });

  it("draws nothing on a day with nowhere to measure from", () => {
    expect(placesNear([place("x", 41.38)], day([]))).toEqual([]);
  });
});
