import { describe, expect, it } from "vite-plus/test";
import type { PlaceDay } from "~/lib/api/placeBrief";
import {
  barGeometry,
  bearingLabel,
  bestDayIndex,
  commonsThumb,
  fitsTitleFont,
  heroSaysEstimated,
  localDateKey,
  photoCredit,
  placeDayLabel,
  placeDayName,
  placeLocalTime,
  rainTick,
  tempPosition,
  tempScale,
  todayIndex,
} from "./place-hero";

// Local midnight at the place, as the server sends it.
const day = (iso: string, highC: number, lowC: number, precipProb = 0): PlaceDay => ({
  date: iso,
  highC,
  lowC,
  condition: "Clear",
  conditionCode: "Clear",
  precipProb,
});

const TOKYO = "Asia/Tokyo";
// 16 Dec 2026, 23:30 UTC: already the 17th in Tokyo.
const now = new Date("2026-12-16T23:30:00Z");
const tokyoWeek = [
  day("2026-12-16T15:00:00Z", 10, 3), // 17th local
  day("2026-12-17T15:00:00Z", 12, 4, 0.6),
  day("2026-12-18T15:00:00Z", 14, 6, 0.1),
  day("2026-12-19T15:00:00Z", 22, 9, 0.12),
];

describe("dates at the place", () => {
  it("finds today on the place's calendar, not the device's", () => {
    expect(localDateKey(now, TOKYO)).toBe("2026-12-17");
    expect(todayIndex(tokyoWeek, now, TOKYO)).toBe(0);
    expect(placeDayLabel(tokyoWeek[0].date, TOKYO, "en")).toBe("Thu");
    expect(placeDayName(tokyoWeek[0].date, TOKYO, "en")).toBe("Thursday 17");
  });

  it("does not assume the first day is today", () => {
    expect(todayIndex(tokyoWeek.slice(1), now, TOKYO)).toBe(-1);
  });

  it("hides the local time when the zone is unknown", () => {
    expect(placeLocalTime(now, "", "en-GB")).toBe("");
    expect(placeLocalTime(now, "Not/AZone", "en-GB")).toBe("");
    expect(placeLocalTime(now, TOKYO, "en-GB")).toBe("08:30");
  });
});

describe("forecast bars", () => {
  it("puts every day on one scale", () => {
    const scale = tempScale(tokyoWeek)!;
    expect(scale).toEqual({ min: 3, max: 22 });
    expect(barGeometry(tokyoWeek[0], scale)).toEqual({ left: 0, width: 36.8 });
    expect(barGeometry(tokyoWeek[3], scale)).toEqual({ left: 31.6, width: 68.4 });
  });

  it("widens the scale to take the current temperature", () => {
    expect(tempScale(tokyoWeek, 1)).toEqual({ min: 1, max: 22 });
    expect(tempPosition(1, tempScale(tokyoWeek, 1)!)).toBe(0);
  });

  it("still draws a flat week", () => {
    const flat = [day("2026-12-16T15:00:00Z", 10, 10)];
    const s = tempScale(flat)!;
    expect(s.max - s.min).toBe(1);
    expect(barGeometry(flat[0], s).width).toBeGreaterThan(0);
  });

  it("draws no rain tick under 20%", () => {
    expect(rainTick(0.19)).toBeUndefined();
    expect(rainTick(0.2)).toBe(20);
    expect(rainTick(1.4)).toBe(100);
  });
});

describe("bestDayIndex", () => {
  it("picks the driest day ahead, then the high nearest 22°C", () => {
    // 18th and 19th share the 10% band; the 19th's 22°C wins.
    expect(bestDayIndex(tokyoWeek, now, TOKYO)).toBe(3);
  });

  it("never picks today, and needs a real choice", () => {
    expect(bestDayIndex(tokyoWeek.slice(0, 2), now, TOKYO)).toBeUndefined();
    expect(bestDayIndex([], now, TOKYO)).toBeUndefined();
  });

  it("breaks a full tie on the earlier day", () => {
    const tie = [day("2026-12-17T15:00:00Z", 20, 9), day("2026-12-18T15:00:00Z", 20, 9)];
    expect(bestDayIndex(tie, now, TOKYO)).toBe(0);
  });
});

describe("fitsTitleFont", () => {
  it("sets Latin-1 names in the title font", () => {
    for (const n of ["Rome", "São Paulo", "San Sebastián de los Reyes", "Zürich", "Hà Nội"]) {
      expect(fitsTitleFont(n), n).toBe(n !== "Hà Nội");
    }
  });

  it("sends a name with any missing glyph to Outfit, whole", () => {
    expect(fitsTitleFont("Łódź")).toBe(false);
    expect(fitsTitleFont("東京")).toBe(false);
    expect(fitsTitleFont("   ")).toBe(false);
  });
});

describe("bearingLabel", () => {
  it("says distance and compass point", () => {
    const from = { latitude: 38.71, longitude: -9.14 };
    expect(bearingLabel(from, { latitude: 38.7131, longitude: -9.1405 })).toBe("350 m N");
    expect(bearingLabel(from, { latitude: 38.7, longitude: -9.15 })).toBe("1.4 km SW");
  });
});

describe("photoCredit", () => {
  it("names the author and licence, and says it was blurred", () => {
    expect(photoCredit({ author: "Jane Doe", licence: "CC BY-SA 4.0", modified: true })).toBe(
      "Photo: Jane Doe, CC BY-SA 4.0 (blurred)",
    );
  });
});

describe("heroSaysEstimated", () => {
  it("labels a stub forecast, which has no current conditions", () => {
    expect(heroSaysEstimated({ estimated: true })).toBe(true);
  });
  it("stays quiet when WeatherKit's temperature is on show beside borrowed days", () => {
    expect(heroSaysEstimated({ estimated: true, current: { tempC: 14 } })).toBe(false);
  });
  it("stays quiet when nothing is estimated", () => {
    expect(heroSaysEstimated({ estimated: false })).toBe(false);
  });
});

describe("commonsThumb", () => {
  it("asks Commons for a thumbnail instead of the original", () => {
    expect(
      commonsThumb(
        "https://upload.wikimedia.org/wikipedia/commons/b/b6/Alfama-CCBY.jpg?utm_source=x",
        640,
      ),
    ).toBe(
      "https://upload.wikimedia.org/wikipedia/commons/thumb/b/b6/Alfama-CCBY.jpg/640px-Alfama-CCBY.jpg",
    );
  });

  it("leaves other images alone", () => {
    expect(commonsThumb("https://media.example/x.jpg", 640)).toBe("https://media.example/x.jpg");
    const svg = "https://upload.wikimedia.org/wikipedia/commons/a/ab/Map.svg";
    expect(commonsThumb(svg, 640)).toBe(svg);
  });
});
