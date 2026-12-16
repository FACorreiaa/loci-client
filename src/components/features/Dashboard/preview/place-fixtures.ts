// Fixture places for the place hero preview (/preview/place-hero). Lisbon and
// Rome are real production answers from 2026-12-16 (WeatherKit, Lisbon's baked
// photo, Lisbon's highlights). The others are made up to cover the states
// production cannot show yet: the OpenWeather fallback, estimated weather, a
// title the condensed font cannot set, and a long name.
import type { PlaceBriefData, PlaceDay, PlaceHighlight } from "~/lib/api/placeBrief";
import type { CityGastronomy } from "~/lib/api/types";

export const PREVIEW_NOW = new Date("2026-12-16T16:40:00Z");

const APPLE = {
  serviceName: "Apple Weather",
  logoLightUrl:
    "https://weatherkit.apple.com/assets/branding/en/Apple_Weather_blk_en_2X_090122.png",
  logoDarkUrl: "https://weatherkit.apple.com/assets/branding/en/Apple_Weather_wht_en_2X_090122.png",
  legalUrl: "https://developer.apple.com/weatherkit/data-source-attribution/",
};

const OPENWEATHER = {
  serviceName: "OpenWeather",
  logoLightUrl: "",
  logoDarkUrl: "",
  legalUrl: "https://openweathermap.org/",
};

type Row = [date: string, high: number, low: number, condition: string, rain?: number];
const days = (rows: Row[]): PlaceDay[] =>
  rows.map(([date, highC, lowC, condition, precipProb = 0]) => ({
    date,
    highC,
    lowC,
    condition,
    conditionCode: condition,
    precipProb,
  }));

const lisbon: PlaceBriefData = {
  city: {
    id: "06827b1a-3db2-4275-a50d-ea39d0376c01",
    name: "Lisbon",
    countryCode: "PT",
    latitude: 38.72,
    longitude: -9.14,
    timeZone: "Europe/Lisbon",
  },
  region: "",
  countryName: "Portugal",
  current: {
    tempC: 13.75,
    feelsLikeC: 12.75,
    condition: "Drizzle",
    conditionCode: "Drizzle",
    isDaylight: true,
  },
  daily: days([
    ["2026-12-16T00:00:00Z", 14.99, 10.17, "Rain", 0.97],
    ["2026-12-17T00:00:00Z", 14.18, 9.24, "Drizzle", 0.67],
    ["2026-12-18T00:00:00Z", 16.65, 13.59, "Rain", 0.84],
    ["2026-12-19T00:00:00Z", 16.14, 11.48, "Drizzle", 0.83],
    ["2026-12-20T00:00:00Z", 14.3, 11.29, "Drizzle", 0.52],
    ["2026-12-21T00:00:00Z", 14.88, 10.8, "Drizzle", 0.37],
    ["2026-12-22T00:00:00Z", 17.61, 13.25, "Drizzle", 0.49],
    ["2026-12-23T00:00:00Z", 15.95, 11.92, "Clouds"],
    ["2026-12-24T00:00:00Z", 13, 9.36, "Clear"],
    ["2026-12-25T00:00:00Z", 12.91, 7.87, "Clear"],
  ]),
  attribution: APPLE,
  photo: {
    blurredUrl:
      "https://media.lociai.fyi/loci-media/public/city-hero/66d30a5d452aa9a699c5be1ed6bd8005d73e73081a31f4fa41b9debed3b310f8.jpg",
    dominantColor: "#908277",
    width: 640,
    height: 393,
    author: "Lacobrigo",
    licence: "CC BY-SA 4.0",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Lisboa837.png",
    modified: true,
  },
  estimated: false,
};

const commons = (path: string) => `https://upload.wikimedia.org/wikipedia/commons/${path}`;
const page = (file: string) => `https://commons.wikimedia.org/wiki/File:${file}`;

const lisbonHighlights: PlaceHighlight[] = [
  [
    "9b3950e6-ecb5-448d-8612-294d48f0cc7e",
    "Alfama District",
    "Historical Site",
    38.7113,
    -9.1291,
    "b/b6/Alfama-CCBY.jpg",
    "Miguel Vieira [2]",
    "CC BY 2.0",
    "Alfama-CCBY.jpg",
  ],
  [
    "1f158190-079c-4662-b877-a2f930394493",
    "Belém Tower (Torre de Belém)",
    "Historical Site",
    38.6915,
    -9.2158,
    "6/65/Torre_Bel%C3%A9m_April_2009-4a.jpg",
    "Alvesgaspar",
    "CC BY-SA 3.0",
    "Torre_Bel%C3%A9m_April_2009-4a.jpg",
  ],
  [
    "70609536-36c2-410f-8722-a2c879fd0100",
    "Café A Brasileira",
    "Cafe",
    38.7138,
    -9.1405,
    "d/d3/A_BRASILEIRA_DO_CHIADO.jpg",
    "VDT2021",
    "CC BY-SA 4.0",
    "A_BRASILEIRA_DO_CHIADO.jpg",
  ],
  [
    "9daab809-65f3-4ae6-9cbd-6da37ee65f56",
    "Cervejaria Ramiro",
    "Restaurant",
    38.7208,
    -9.1306,
    "8/80/Cervejaria_Ramiro_%2842981230401%29.jpg",
    "Kent Wang from London, United Kingdom",
    "CC BY-SA 2.0",
    "Cervejaria_Ramiro_(42981230401).jpg",
  ],
  [
    "b1fe3fa7-a27d-470a-a356-a7da28177af8",
    "LX Factory",
    "Neighbourhood",
    38.7058,
    -9.2105,
    "5/54/LX_Factory_%2822379332901%29.jpg",
    "Bex Walton from London, England",
    "CC BY 2.0",
    "LX_Factory_(22379332901).jpg",
  ],
  [
    "cd0b90a4-d032-4b5f-97b8-ea8299205414",
    "Mercado da Ribeira (Time Out Market)",
    "Market",
    38.6985,
    -9.205,
    "d/dd/Mercado_da_Ribeira%2C_Time_Out_Market%2C_Lisbon.jpg",
    "Sonse",
    "CC BY 2.0",
    "Mercado_da_Ribeira,_Time_Out_Market,_Lisbon.jpg",
  ],
].map(([poiId, name, category, latitude, longitude, path, imageAuthor, imageLicence, file]) => ({
  poiId: poiId as string,
  name: name as string,
  category: category as string,
  latitude: latitude as number,
  longitude: longitude as number,
  imageUrl: commons(path as string),
  imageAuthor: imageAuthor as string,
  imageLicence: imageLicence as string,
  imageSourceUrl: page(file as string),
}));

const rome: PlaceBriefData = {
  city: {
    id: "548c8592-b568-49ec-8cba-17872e50e887",
    name: "Rome",
    countryCode: "IT",
    latitude: 41.89,
    longitude: 12.51,
    timeZone: "Europe/Rome",
  },
  region: "Lazio",
  countryName: "Italy",
  current: {
    tempC: 11.03,
    feelsLikeC: 10.99,
    condition: "Clouds",
    conditionCode: "PartlyCloudy",
    isDaylight: false,
  },
  daily: days([
    ["2026-12-15T23:00:00Z", 15.58, 3.12, "Clear"],
    ["2026-12-16T23:00:00Z", 14.48, 6.34, "Drizzle", 0.43],
    ["2026-12-17T23:00:00Z", 15.98, 11.71, "Rain", 0.92],
    ["2026-12-18T23:00:00Z", 15.01, 11.82, "Rain", 0.94],
    ["2026-12-19T23:00:00Z", 15.34, 11.91, "Rain", 0.95],
    ["2026-12-20T23:00:00Z", 13.31, 8.56, "Rain", 0.82],
    ["2026-12-21T23:00:00Z", 12.47, 6.14, "Rain", 0.88],
    ["2026-12-22T23:00:00Z", 12.52, 7.75, "Drizzle", 0.85],
    ["2026-12-23T23:00:00Z", 12.62, 7.75, "Clouds"],
    ["2026-12-24T23:00:00Z", 11.41, 5.9, "Clear"],
  ]),
  attribution: APPLE,
  photo: undefined,
  estimated: false,
};

// Made up: the OpenWeather fallback (no current, five days) with a photo colour.
const saoPaulo: PlaceBriefData = {
  city: {
    id: "",
    name: "São Paulo",
    countryCode: "BR",
    latitude: -23.55,
    longitude: -46.63,
    timeZone: "America/Sao_Paulo",
  },
  region: "São Paulo",
  countryName: "Brazil",
  current: undefined,
  daily: days([
    ["2026-12-16T03:00:00Z", 29, 19, "Thunderstorm", 0.7],
    ["2026-12-17T03:00:00Z", 27, 19, "Rain", 0.55],
    ["2026-12-18T03:00:00Z", 30, 20, "Clouds", 0.15],
    ["2026-12-19T03:00:00Z", 31, 21, "Clear"],
    ["2026-12-20T03:00:00Z", 28, 20, "Storm", 0.8],
  ]),
  attribution: OPENWEATHER,
  photo: undefined,
  estimated: false,
};

// Made up: estimated weather and a title the condensed subset cannot set.
const lodz: PlaceBriefData = {
  city: {
    id: "",
    name: "Łódź",
    countryCode: "PL",
    latitude: 51.76,
    longitude: 19.46,
    timeZone: "Europe/Warsaw",
  },
  region: "Łódź Voivodeship",
  countryName: "Poland",
  current: undefined,
  daily: days([
    ["2026-12-15T23:00:00Z", 2, -3, "Snow", 0.6],
    ["2026-12-16T23:00:00Z", 1, -4, "Clouds", 0.2],
    ["2026-12-17T23:00:00Z", 3, -2, "Fog"],
    ["2026-12-18T23:00:00Z", 4, 0, "Rain", 0.45],
    ["2026-12-19T23:00:00Z", 2, -5, "Clear"],
  ]),
  attribution: undefined,
  photo: undefined,
  estimated: true,
};

// Made up: the longest name in the issue's checklist, with WeatherKit.
const sanSebastian: PlaceBriefData = {
  city: {
    id: "",
    name: "San Sebastián de los Reyes",
    countryCode: "ES",
    latitude: 40.55,
    longitude: -3.63,
    timeZone: "Europe/Madrid",
  },
  region: "Community of Madrid",
  countryName: "Spain",
  current: {
    tempC: 9.4,
    feelsLikeC: 7.8,
    condition: "Clear",
    conditionCode: "Clear",
    isDaylight: true,
  },
  daily: days([
    ["2026-12-15T23:00:00Z", 12, 1, "Clear"],
    ["2026-12-16T23:00:00Z", 13, 2, "Clear"],
    ["2026-12-17T23:00:00Z", 11, 4, "Clouds", 0.25],
    ["2026-12-18T23:00:00Z", 10, 5, "Rain", 0.6],
    ["2026-12-19T23:00:00Z", 12, 3, "Clear"],
    ["2026-12-20T23:00:00Z", 14, 3, "Clear"],
    ["2026-12-21T23:00:00Z", 13, 2, "Clouds"],
  ]),
  attribution: APPLE,
  photo: undefined,
  estimated: false,
};

// Made up for the preview: Rome's food list, cached.
const romeFood: CityGastronomy = {
  city_name: "Rome",
  country: "Italy",
  overview: "",
  culinary_traditions: [],
  dining_tips: [],
  dishes: [
    [
      "Cacio e pepe",
      "",
      "Tonnarelli with pecorino romano and black pepper, emulsified with pasta water.",
      true,
    ],
    ["Carbonara", "", "Guanciale, egg yolk, pecorino and pepper. No cream.", true],
    ["Supplì", "", "Fried rice croquettes with a string of mozzarella inside.", true],
    [
      "Carciofi alla giudia",
      "",
      "Whole artichokes fried twice until the leaves crisp, from the Jewish quarter.",
      false,
    ],
    ["Pizza al taglio", "", "Rectangular pizza sold by weight and cut with scissors.", false],
    ["Maritozzo", "", "A sweet bun split and filled with whipped cream.", false],
  ].map(([name, local_name, description, is_signature]) => ({
    name: name as string,
    local_name: local_name as string,
    description: description as string,
    category: "main" as const,
    is_signature: is_signature as boolean,
    tags: [],
    places: [],
  })),
};

export interface PreviewPlace {
  id: string;
  label: string;
  brief?: PlaceBriefData;
  highlights?: PlaceHighlight[];
  /** The traveller's own fix: bearings on highlights. */
  from?: { latitude: number; longitude: number };
  /** `null`: not cached, so the dashboard offers the button. */
  food?: CityGastronomy | null;
}

export const PREVIEW_PLACES: PreviewPlace[] = [
  {
    id: "lisbon",
    label: "Lisbon (real, photo, here)",
    brief: lisbon,
    highlights: lisbonHighlights,
    from: { latitude: 38.711, longitude: -9.139 },
    food: null,
  },
  { id: "rome", label: "Rome (real, no photo)", brief: rome, food: romeFood },
  { id: "sao-paulo", label: "São Paulo (fallback weather)", brief: saoPaulo },
  { id: "lodz", label: "Łódź (estimated, Outfit title)", brief: lodz },
  { id: "san-sebastian", label: "San Sebastián de los Reyes", brief: sanSebastian },
  { id: "none", label: "No place (locate band)" },
];
