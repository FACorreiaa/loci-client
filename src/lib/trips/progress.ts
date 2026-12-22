/**
 * Trip progress: counts from a trip's stop marks, and the words the card, the
 * header, the stamp and the recap use for them. Pure: no Solid, no DOM.
 */
import type { StopMark } from "~/lib/api/gamification";
import type { AchievementSummary } from "~/lib/api/achievements";
import type { Trip } from "~/lib/api/trips";

export type MarkOf = (stopId: string, server: StopMark) => StopMark;

export interface TripProgress {
  total: number;
  /** Done stops. */
  seen: number;
  open: number;
  skipped: number;
  /** open + skipped. */
  left: number;
  /** Latest statusAt among done stops that are not fromHistory. */
  lastWalkedAt?: string;
  /** finishedAt set, total > 0 and seen === total. */
  everyStop: boolean;
  /** Latest statusAt of any stop, when everyStop. */
  everyStopAt?: string;
}

type Progressed = Pick<Trip, "days" | "finishedAt" | "walkVisits">;

const latest = (a: string | undefined, b: string | undefined): string | undefined => {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
};

export function progressOf(trip: Progressed, markOf?: MarkOf): TripProgress {
  let total = 0;
  let seen = 0;
  let open = 0;
  let skipped = 0;
  let lastWalkedAt: string | undefined;
  let lastAny: string | undefined;
  for (const day of trip.days) {
    for (const s of day.stops) {
      total++;
      const server = s.mark ?? "open";
      const mark = markOf ? markOf(s.id, server) : server;
      lastAny = latest(lastAny, s.statusAt);
      if (mark === "done") {
        seen++;
        if (!s.fromHistory) lastWalkedAt = latest(lastWalkedAt, s.statusAt);
      } else if (mark === "skipped") skipped++;
      else open++;
    }
  }
  const everyStop = !!trip.finishedAt && total > 0 && seen === total;
  return {
    total,
    seen,
    open,
    skipped,
    left: open + skipped,
    lastWalkedAt,
    everyStop,
    everyStopAt: everyStop ? lastAny : undefined,
  };
}

const LOCALE = "en-GB";

/** "3 Mar", or "3 Mar 2025" when the year is not `now`'s, both read in `timeZone`. */
export function stampDate(iso: string, now: Date, timeZone?: string): string {
  const d = new Date(iso);
  const year = (x: Date) =>
    new Intl.DateTimeFormat(LOCALE, { year: "numeric", timeZone }).format(x);
  const sameYear = year(d) === year(now);
  return new Intl.DateTimeFormat(LOCALE, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone,
  }).format(d);
}

export function cardProgressLine(
  trip: Progressed,
  now: Date,
  timeZone?: string,
): string | undefined {
  const p = progressOf(trip);
  if (trip.finishedAt) {
    return p.everyStop ? "Every stop" : `Finished ${stampDate(trip.finishedAt, now, timeZone)}`;
  }
  if (p.seen === 0) return undefined;
  return `${p.seen} of ${p.total} seen`;
}

export function progressLine(p: TripProgress, now: Date, timeZone?: string): string | undefined {
  if (p.seen === 0) return undefined;
  const count = `${p.seen} of ${p.total} seen`;
  return p.lastWalkedAt
    ? `${count} · last walked ${stampDate(p.lastWalkedAt, now, timeZone)}`
    : count;
}

export interface TripStamp {
  text: string;
  tail?: string;
}

/** The stamp's words from the three facts alone, for a page that holds no trip. */
export function stampText(
  i: { finishedAt?: string; everyStop?: boolean; everyStopAt?: string; visits?: number },
  now: Date,
  timeZone?: string,
): string | undefined {
  if (!i.finishedAt) return undefined;
  const head = i.everyStop
    ? `Every stop · ${stampDate(i.everyStopAt ?? i.finishedAt, now, timeZone)}`
    : `Finished ${stampDate(i.finishedAt, now, timeZone)}`;
  return i.visits !== undefined && i.visits >= 2 ? `${head} · over ${i.visits} visits` : head;
}

export function stampOf(
  trip: Progressed,
  p: TripProgress,
  now: Date,
  timeZone?: string,
): TripStamp | undefined {
  const text = stampText(
    {
      finishedAt: trip.finishedAt,
      everyStop: p.everyStop,
      everyStopAt: p.everyStopAt,
      visits: trip.walkVisits,
    },
    now,
    timeZone,
  );
  if (!text) return undefined;
  if (p.open > 0) return { text, tail: p.open === 1 ? "1 new stop" : `${p.open} new stops` };
  if (p.skipped > 0) return { text, tail: `${p.skipped} left` };
  return { text };
}

export function beenHereLabel(iso: string | undefined, timeZone?: string): string {
  if (!iso) return "Been here";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Been here";
  const when = new Intl.DateTimeFormat(LOCALE, {
    month: "short",
    year: "numeric",
    timeZone,
  }).format(d);
  return `Been here · ${when}`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function earnedLine(
  earned: readonly Pick<AchievementSummary, "title" | "kind" | "tier">[],
): string | undefined {
  if (earned.length === 0) return undefined;
  const names = earned.map((a) =>
    a.kind === "track" && a.tier !== "none" ? `${a.title} ${capital(a.tier)}` : a.title,
  );
  return `Earned here: ${names.join(" · ")}`;
}

/** The recap's line. `finishedOn` is a plain YYYY-MM-DD, read by its parts so no zone moves it. */
export function finishOnLine(
  card: { finishedOn: string; visits: number; everyStop: boolean },
  now: Date,
): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(card.finishedOn);
  if (!m) return undefined;
  const noon = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)).toISOString();
  return stampText(
    { finishedAt: noon, everyStop: card.everyStop, visits: card.visits },
    now,
    "UTC",
  );
}

/** Days to stamp when nothing is left to tick and the trip is not finished. Reads server marks only. */
export function unstampedDays(trip: Progressed): string[] {
  if (trip.finishedAt) return [];
  let total = 0;
  for (const d of trip.days) {
    for (const s of d.stops) {
      total++;
      if ((s.mark ?? "open") === "open") return [];
    }
  }
  if (total === 0) return [];
  return trip.days.filter((d) => d.stops.length > 0 && !d.completedAt).map((d) => d.id);
}

/**
 * Whether marking these stops done would finish the trip, by the server's rule:
 * every day with stops is stamped, or has nothing open and at least one done.
 */
export function finishesTrip(
  trip: Progressed,
  stopIds: readonly string[],
  markOf?: MarkOf,
): boolean {
  if (trip.finishedAt) return false;
  const marking = new Set(stopIds);
  const days = trip.days.filter((d) => d.stops.length > 0);
  return (
    days.length > 0 &&
    days.every((d) => {
      if (d.completedAt) return true;
      const marks = new Set(
        d.stops.map((s): StopMark => {
          const server = s.mark ?? "open";
          return marking.has(s.id) ? "done" : markOf ? markOf(s.id, server) : server;
        }),
      );
      return marks.has("done") && !marks.has("open");
    })
  );
}

export function dayIdOfStop(trip: Pick<Trip, "days">, stopId: string): string | undefined {
  return trip.days.find((d) => d.stops.some((s) => s.id === stopId))?.id;
}

export { pickUpHref } from "./pick-up-href";
