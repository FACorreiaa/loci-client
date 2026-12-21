// The place hero's arithmetic: dates in the place's own zone, the shared
// temperature scale of the forecast bars, the best day to plan, whether the
// title font can set a name, and the distance-and-bearing of a highlight.
// Pure, so every rule here is tested without a DOM.
import type { PlaceDay } from "~/lib/api/placeBrief";

/** A zone the runtime accepts, else undefined (the device's zone). */
const zoneOrDevice = (tz: string): string | undefined => {
  if (!tz) return undefined;
  try {
    // Throws a RangeError for a zone the runtime does not know.
    return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone
      ? tz
      : undefined;
  } catch {
    return undefined;
  }
};

/** `YYYY-MM-DD` of an instant, on the place's calendar. */
export const localDateKey = (instant: Date, tz: string): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zoneOrDevice(tz),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
};

/** "Sat": a forecast day is local midnight at the place, so read it there. */
export const placeDayLabel = (iso: string, tz: string, locale?: string): string =>
  iso
    ? new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: zoneOrDevice(tz) }).format(
        new Date(iso),
      )
    : "";

/**
 * "Wednesday 23", for the Plan action: with ten days shown, the weekday alone
 * can name today as well.
 */
export const placeDayName = (iso: string, tz: string, locale?: string): string => {
  if (!iso) return "";
  const at = new Date(iso);
  const zone = zoneOrDevice(tz);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: zone }).format(at);
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", timeZone: zone }).format(at);
  return `${weekday} ${day}`;
};

/** "16 Dec" in the place's zone. */
export const placeDateLabel = (now: Date, tz: string, locale?: string): string =>
  new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: zoneOrDevice(tz),
  }).format(now);

/** "14:05" at the place; empty when its zone is unknown, so nothing wrong is shown. */
export const placeLocalTime = (now: Date, tz: string, locale?: string): string => {
  const zone = zoneOrDevice(tz);
  if (!zone) return "";
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: zone,
  }).format(now);
};

/** Index of today on the place's calendar, or -1. Never assumes `daily[0]`. */
export const todayIndex = (days: PlaceDay[], now: Date, tz: string): number => {
  const today = localDateKey(now, tz);
  return days.findIndex((d) => d.date && localDateKey(new Date(d.date), tz) === today);
};

/** The days from today on; a brief can start a day early around midnight. */
export const daysFromToday = (days: PlaceDay[], now: Date, tz: string): PlaceDay[] => {
  const today = localDateKey(now, tz);
  return days.filter((d) => d.date && localDateKey(new Date(d.date), tz) >= today);
};

export interface TempScale {
  min: number;
  max: number;
}

/** One scale for every bar, so a warm day reads as warm against the week. */
export const tempScale = (days: PlaceDay[], currentC?: number): TempScale | undefined => {
  if (days.length === 0) return undefined;
  let min = Math.min(...days.map((d) => d.lowC));
  let max = Math.max(...days.map((d) => d.highC));
  if (currentC !== undefined && Number.isFinite(currentC)) {
    min = Math.min(min, currentC);
    max = Math.max(max, currentC);
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return undefined;
  // A flat week still draws a visible bar.
  if (max - min < 1) return { min: min - 0.5, max: max + 0.5 };
  return { min, max };
};

const pct = (v: number): number => Math.round(Math.min(100, Math.max(0, v)) * 10) / 10;

/** Where a day's low-to-high bar sits on the scale, in percent of the track. */
export const barGeometry = (day: PlaceDay, scale: TempScale): { left: number; width: number } => {
  const span = scale.max - scale.min;
  const left = ((day.lowC - scale.min) / span) * 100;
  const right = ((day.highC - scale.min) / span) * 100;
  return { left: pct(left), width: pct(Math.max(right - left, 2)) };
};

/** Where a temperature sits on the scale, in percent. */
export const tempPosition = (c: number, scale: TempScale): number =>
  pct(((c - scale.min) / (scale.max - scale.min)) * 100);

/** Rain under 20% is noise and draws no tick. */
export const RAIN_TICK_MIN = 0.2;
export const rainTick = (precipProb: number): number | undefined =>
  precipProb >= RAIN_TICK_MIN ? Math.round(Math.min(1, precipProb) * 100) : undefined;

const COMFORT_C = 22;

/** 10% bands, so 32% and 35% rain tie and the temperature decides. */
const rainBand = (p: number): number => Math.round(p * 10);

/**
 * The day to suggest planning: a day after today with the least rain, then the
 * high closest to a comfortable 22°C, then the earliest. Deterministic, so the
 * mark does not move between renders. Undefined with fewer than two days ahead:
 * a "best" of one is not a choice.
 */
export const bestDayIndex = (days: PlaceDay[], now: Date, tz: string): number | undefined => {
  const today = localDateKey(now, tz);
  const candidates = days
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => d.date && localDateKey(new Date(d.date), tz) > today);
  if (candidates.length < 2) return undefined;
  candidates.sort(
    (a, b) =>
      rainBand(a.d.precipProb) - rainBand(b.d.precipProb) ||
      Math.abs(a.d.highC - COMFORT_C) - Math.abs(b.d.highC - COMFORT_C) ||
      a.i - b.i,
  );
  return candidates[0].i;
};

// The title subset (public/fonts/sofia-sans-extra-condensed-800-title.woff2):
// space to colon, A–Z, the middle dot, Latin-1 capitals except ×, en dash and
// the curly apostrophe. Keep in step with the subset command in DESIGN.md.
const TITLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x20, 0x3a],
  [0x41, 0x5a],
  [0xb7, 0xb7],
  [0xc0, 0xd6],
  [0xd8, 0xde],
  [0x2013, 0x2013],
  [0x2019, 0x2019],
];

/** How the title is set: upper case, as the font draws it. */
export const titleText = (name: string): string => name.toLocaleUpperCase("en");

/**
 * Whether the condensed title font has every glyph of `name`. CSS falls back
 * glyph by glyph, so ŁÓDŹ would mix two typefaces; on any miss the whole title
 * is set in Outfit instead.
 */
export const fitsTitleFont = (name: string): boolean => {
  for (const ch of titleText(name)) {
    const cp = ch.codePointAt(0)!;
    if (!TITLE_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi)) return false;
  }
  return name.trim().length > 0;
};

const EARTH_M = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** "350 m NE" from the traveller to a place, for the device tier only. */
export const bearingLabel = (
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): string => {
  const φ1 = rad(from.latitude);
  const φ2 = rad(to.latitude);
  const Δφ = φ2 - φ1;
  const Δλ = rad(to.longitude - from.longitude);
  const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  const metres = 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(a)));
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const dir = COMPASS[Math.round(deg / 45) % 8];
  const dist =
    metres < 1000
      ? `${Math.max(10, Math.round(metres / 10) * 10)} m`
      : `${(Math.round(metres / 100) / 10).toFixed(1)} km`;
  return `${dist} ${dir}`;
};

/**
 * Whether the hero's credit row says "Estimated weather". `estimated` describes
 * the days: a stub forecast, or days the fallback forecast while WeatherKit is
 * credited for the current conditions. Only WeatherKit sends `current`, so
 * with a temperature on show the label would wrongly cover it; the days say
 * "estimated" beside their own heading instead.
 */
export const heroSaysEstimated = (b: Readonly<{ estimated: boolean; current?: object }>): boolean =>
  b.estimated && b.current === undefined;

/** "Photo: Jane Doe, CC BY-SA 4.0 (blurred)". */
export const photoCredit = (p: { author: string; licence: string; modified: boolean }): string =>
  `Photo: ${p.author}, ${p.licence}${p.modified ? " (blurred)" : ""}`;

const COMMONS_ORIGINAL =
  /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/([0-9a-f])\/([0-9a-f]{2})\/([^/?#]+)/;

/**
 * A Wikimedia Commons original as a thumbnail `width` pixels wide. Commons
 * only renders its standard widths (250, 330, 500, 960, 1280, ...): any other
 * width answers with an error, not an image. Highlights
 * arrive as full-size originals, often several megabytes; Commons serves any
 * width from /thumb/ on the same host. SVG and other URLs pass through.
 */
export const commonsThumb = (url: string, width: number): string => {
  const m = COMMONS_ORIGINAL.exec(url);
  if (!m || /\.svg$/i.test(m[3])) return url;
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${m[1]}/${m[2]}/${m[3]}/${width}px-${m[3]}`;
};
