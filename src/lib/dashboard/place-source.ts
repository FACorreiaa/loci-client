// Which place the dashboard's hero describes. Tiers, first match wins:
//
//   1. device: the traveller has already granted location, so we have a fix;
//   2. trip: today's trip day, else an upcoming trip (its city id, else its name);
//   3. profile: the city on the profile, with its country when that is a code;
//   4. none: nothing to go on. The dashboard offers "Use my location" and asks
//      for nothing on load. There is no stand-in city: a hero about Lisbon for
//      someone in Oslo would be wrong, not helpful.
import type { UserLocation } from "~/contexts/LocationContext";
import type { NextTrip } from "./next-trip";
import type { TripToday } from "./today";

export type PlaceSource =
  | { kind: "device"; key: string; latitude: number; longitude: number }
  | {
      kind: "trip" | "profile";
      key: string;
      cityId?: string;
      cityName: string;
      countryCode?: string;
    }
  | { kind: "none" };

export interface PlaceSourceInputs {
  /** Only set when permission was already granted; reading it never prompts. */
  device: UserLocation | null | undefined;
  today: TripToday | undefined;
  next: NextTrip | undefined;
  profile: { city?: string; country?: string } | undefined;
}

/** ~1 km. Walking across town is the same place. */
const round2 = (v: number): number => Math.round(v * 100) / 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALPHA2 = /^[A-Za-z]{2}$/;

/** The id when the contract will take it (a UUID), else nothing. */
export const validCityId = (id: string | undefined): string | undefined =>
  id && UUID.test(id) ? id.toLowerCase() : undefined;

/** A two-letter code, upper-cased; the free-text "Portugal" is not one. */
export const countryCodeOf = (country: string | undefined): string | undefined => {
  const c = country?.trim() ?? "";
  return ALPHA2.test(c) ? c.toUpperCase() : undefined;
};

const cityNameOf = (name: string | undefined): string | undefined => {
  const n = name?.trim() ?? "";
  return n.length > 0 && n.length <= 200 ? n : undefined;
};

const tripSource = (
  cityId: string | undefined,
  cityName: string | undefined,
): PlaceSource | undefined => {
  const id = validCityId(cityId);
  const name = cityNameOf(cityName);
  if (!id && !name) return undefined;
  return {
    kind: "trip",
    key: id ?? `name:${name!.toLowerCase()}`,
    cityId: id,
    cityName: name ?? "",
  };
};

export const pickPlaceSource = (inputs: PlaceSourceInputs): PlaceSource => {
  const d = inputs.device;
  if (d && Number.isFinite(d.latitude) && Number.isFinite(d.longitude)) {
    const latitude = round2(d.latitude);
    const longitude = round2(d.longitude);
    return { kind: "device", key: `${latitude},${longitude}`, latitude, longitude };
  }

  // Today's day first: on a multi-city trip the day names the city it is spent in.
  const t = inputs.today;
  if (t) {
    const src =
      tripSource(t.day.cityId, t.day.cityName) ?? tripSource(t.trip.cityId, t.trip.cityName);
    if (src) return src;
  }
  const n = inputs.next;
  if (n && n.kind === "upcoming") {
    const first = [...n.trip.days].sort((a, b) => a.dayNumber - b.dayNumber)[0];
    const src =
      tripSource(first?.cityId, first?.cityName) ?? tripSource(n.trip.cityId, n.trip.cityName);
    if (src) return src;
  }

  const city = cityNameOf(inputs.profile?.city);
  if (city) {
    const countryCode = countryCodeOf(inputs.profile?.country);
    return {
      kind: "profile",
      key: `name:${city.toLowerCase()}|${countryCode ?? ""}`,
      cityName: city,
      countryCode,
    };
  }

  return { kind: "none" };
};
