/* A three-day Barcelona trip for the live day preview. No server is involved. */

import { TripPace } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import type { Trip, TripStop } from "@/lib/api/trips";
import type { FoundPlace } from "../types";

type Seed = {
  id: string;
  name: string;
  at?: [number, number];
  mark?: TripStop["mark"];
  check?: "checked" | "not_found";
};

const stop = (seed: Seed, orderIndex: number): TripStop => ({
  id: seed.id,
  poiId: `poi-${seed.id}`,
  orderIndex,
  name: seed.name,
  notes: "",
  mark: seed.mark,
  latitude: seed.at?.[0],
  longitude: seed.at?.[1],
  check: seed.check ? { status: seed.check, hours: "not_listed" } : undefined,
});

const day = (id: string, dayNumber: number, date: string, seeds: Seed[]) => ({
  id,
  dayNumber,
  date,
  cityName: "Barcelona",
  cityLat: 41.3874,
  cityLon: 2.1686,
  stops: seeds.map(stop),
});

export const PREVIEW_DAY_ID = "day-1";

export const barcelonaTrip = (): Trip => ({
  id: "preview-barcelona",
  userId: "preview-user",
  cityName: "Barcelona",
  title: "Three days in Barcelona",
  constraints: { pace: TripPace.MODERATE, interests: [] },
  version: 1n,
  createdAt: "2026-12-01T09:00:00Z",
  updatedAt: "2026-12-01T09:00:00Z",
  viewerRole: "owner",
  flights: [],
  stays: [
    {
      cityName: "Barcelona",
      name: "Hotel Eixample",
      latitude: 41.3916,
      longitude: 2.1652,
    },
  ],
  days: [
    day(PREVIEW_DAY_ID, 1, "2026-12-07", [
      // Done: greyed, and off the route.
      { id: "mila", name: "Casa Milà", at: [41.3953, 2.1619], mark: "done", check: "checked" },
      { id: "sagrada", name: "Sagrada Família", at: [41.4036, 2.1744], check: "checked" },
      { id: "guell", name: "Park Güell", at: [41.4145, 2.1527], check: "checked" },
      // The map could not find it, in a city the map does cover: doubtful.
      { id: "bunkers", name: "Bunkers del Carmel", at: [41.4193, 2.1617], check: "not_found" },
      { id: "boqueria", name: "La Boqueria", at: [41.3817, 2.1716], check: "checked" },
      // No position: stays in the list, gets no leg.
      { id: "tapas", name: "Tapas with Marta" },
    ]),
    day("day-2", 2, "2026-12-08", [
      { id: "miro", name: "Fundació Joan Miró", at: [41.3686, 2.16], check: "checked" },
      { id: "mnac", name: "Museu Nacional d'Art de Catalunya", at: [41.3684, 2.1535] },
      { id: "blai", name: "Carrer de Blai", at: [41.374, 2.165] },
    ]),
    day("day-3", 3, "2026-12-09", [
      { id: "picasso", name: "Museu Picasso", at: [41.3852, 2.181], check: "checked" },
      { id: "catedral", name: "Catedral de Barcelona", at: [41.384, 2.1762] },
      { id: "barceloneta", name: "Platja de la Barceloneta", at: [41.3784, 2.1925] },
    ]),
  ],
});

const PLACES: FoundPlace[] = [
  {
    name: "Estació de Sants",
    detail: "Train station",
    position: { latitude: 41.379, longitude: 2.14 },
  },
  {
    name: "Plaça de Catalunya",
    detail: "Square",
    position: { latitude: 41.387, longitude: 2.17 },
  },
  {
    name: "Arc de Triomf",
    detail: "Monument",
    position: { latitude: 41.391, longitude: 2.1806 },
  },
];

/** The start picker's search, answered from three fixed places. */
export const searchPreviewPlaces = async (query: string): Promise<FoundPlace[]> => {
  await new Promise((r) => setTimeout(r, 250));
  const q = query.trim().toLowerCase();
  return PLACES.filter((p) => p.name.toLowerCase().includes(q));
};
