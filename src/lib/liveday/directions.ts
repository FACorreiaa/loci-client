/* ============================================================
   Mapbox Directions for a walked, cycled or driven route.

   One request covers a day: Mapbox takes up to 25 coordinates,
   so a longer route is split into requests that share their
   boundary point and the legs come back as one joined list.
   `fetch` is handed in, so nothing here touches the network on
   its own and the parser is tested against canned answers.
   ============================================================ */

import type { LineString, Position } from "geojson";
import type { Coord, TravelMode } from "./types";

/** Mapbox's limit for the walking, cycling and driving profiles. */
export const MAX_COORDINATES = 25;

const PROFILE: Record<TravelMode, string> = {
  walk: "walking",
  bike: "cycling",
  car: "driving",
};

export interface DirectionsLeg {
  meters: number;
  seconds: number;
  /** The street route, as [longitude, latitude] pairs. */
  line: LineString;
}

export type DirectionsFailure =
  | "aborted"
  /** Mapbox found no way between two of the points (NoRoute, NoSegment). */
  | "no_route"
  | "rate_limited"
  | "no_token"
  | "http"
  | "network"
  | "bad_response";

export class DirectionsError extends Error {
  readonly kind: DirectionsFailure;
  readonly status?: number;
  /** From `Retry-After` on a 429, when Mapbox sends one. */
  readonly retryAfterSeconds?: number;

  constructor(
    kind: DirectionsFailure,
    message: string,
    extra: { status?: number; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = "DirectionsError";
    this.kind = kind;
    this.status = extra.status;
    this.retryAfterSeconds = extra.retryAfterSeconds;
  }
}

export const isAborted = (err: unknown) => err instanceof DirectionsError && err.kind === "aborted";

/** The part of a fetch answer this module reads. The global `fetch` fits. */
export interface DirectionsResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export type DirectionsFetch = (
  url: string,
  init: { signal?: AbortSignal },
) => Promise<DirectionsResponse>;

export interface DirectionsRequest {
  /** The route's points in order; a leg comes back for each neighbouring pair. */
  points: readonly Coord[];
  mode: TravelMode;
  token: string | undefined;
  fetch: DirectionsFetch;
  signal?: AbortSignal;
}

/** The Mapbox token the map already uses. Read when asked, never at load. */
export const mapboxToken = (): string | undefined => import.meta.env.VITE_MAPBOX_API_KEY;

/** Five decimals is about a metre: enough for a route, and stable as a cache key. */
export const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

const lonLat = (c: Coord): Position => [round5(c.longitude), round5(c.latitude)];

/**
 * Splits a route into runs of at most `max` points. Each run starts on the
 * point the one before ended on, so their legs join with none missing and
 * none doubled, and no run is ever left with a single point.
 */
export function splitPoints<T>(points: readonly T[], max = MAX_COORDINATES): T[][] {
  const runs: T[][] = [];
  let start = 0;
  while (start < points.length - 1) {
    const end = Math.min(start + max - 1, points.length - 1);
    runs.push(points.slice(start, end + 1));
    start = end;
  }
  return runs;
}

export function directionsUrl(points: readonly Coord[], mode: TravelMode, token: string): string {
  const path = points.map((p) => lonLat(p).join(",")).join(";");
  // `steps` is what carries a line per leg; the whole-route overview is not needed.
  const query = new URLSearchParams({
    alternatives: "false",
    geometries: "geojson",
    overview: "false",
    steps: "true",
    access_token: token,
  });
  return `https://api.mapbox.com/directions/v5/mapbox/${PROFILE[mode]}/${path}?${query.toString()}`;
}

/**
 * One leg per neighbouring pair of points. Fewer than two points is no route
 * and makes no request. Throws a `DirectionsError`; nothing else escapes.
 */
export async function fetchDirections(req: DirectionsRequest): Promise<DirectionsLeg[]> {
  if (req.points.length < 2) return [];
  if (!req.token) throw new DirectionsError("no_token", "No Mapbox token is configured");
  const legs: DirectionsLeg[] = [];
  for (const run of splitPoints(req.points)) {
    legs.push(...(await fetchRun(run, req, req.token)));
  }
  return legs;
}

/**
 * `fetchDirections` with the fetch and the token filled in: the shape the leg
 * cache asks for. The token is read on each call, not when this is made.
 */
export const directionsFetcher =
  (fetch: DirectionsFetch, token: () => string | undefined = mapboxToken) =>
  (points: readonly Coord[], mode: TravelMode, signal?: AbortSignal): Promise<DirectionsLeg[]> =>
    fetchDirections({ points, mode, token: token(), fetch, signal });

const aborted = () => new DirectionsError("aborted", "The directions request was cancelled");

async function fetchRun(
  points: Coord[],
  req: DirectionsRequest,
  token: string,
): Promise<DirectionsLeg[]> {
  if (req.signal?.aborted) throw aborted();

  let res: DirectionsResponse;
  let body: unknown;
  try {
    res = await req.fetch(directionsUrl(points, req.mode, token), { signal: req.signal });
    if (res.status === 429) {
      const wait = Number(res.headers.get("Retry-After"));
      throw new DirectionsError("rate_limited", "Mapbox is rate limiting directions", {
        status: 429,
        retryAfterSeconds: Number.isFinite(wait) && wait > 0 ? wait : undefined,
      });
    }
    if (!res.ok) {
      throw new DirectionsError("http", `Mapbox answered ${res.status}`, { status: res.status });
    }
    body = await res.json();
  } catch (err) {
    if (err instanceof DirectionsError) throw err;
    if (req.signal?.aborted || (err instanceof Error && err.name === "AbortError")) throw aborted();
    throw new DirectionsError("network", err instanceof Error ? err.message : "Network failure");
  }
  return parseLegs(body, points);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

const isPosition = (v: unknown): v is Position =>
  Array.isArray(v) && v.length >= 2 && typeof v[0] === "number" && typeof v[1] === "number";

/** Reads Mapbox's answer for one request. Exported for the tests. */
export function parseLegs(body: unknown, points: readonly Coord[]): DirectionsLeg[] {
  if (!isRecord(body)) throw new DirectionsError("bad_response", "Mapbox sent no JSON object");
  // No route is a 200 with a code in the body, not an HTTP error.
  if (body.code === "NoRoute" || body.code === "NoSegment") {
    throw new DirectionsError("no_route", `Mapbox found no route (${body.code})`);
  }
  const route = Array.isArray(body.routes) ? (body.routes[0] as unknown) : undefined;
  const legs = isRecord(route) && Array.isArray(route.legs) ? (route.legs as unknown[]) : undefined;
  if (body.code !== "Ok" || !legs || legs.length !== points.length - 1) {
    throw new DirectionsError("bad_response", "Mapbox's answer did not match the request");
  }
  return legs.map((leg, i) => {
    if (!isRecord(leg) || typeof leg.distance !== "number" || typeof leg.duration !== "number") {
      throw new DirectionsError("bad_response", "A leg came back without distance or duration");
    }
    return {
      meters: leg.distance,
      seconds: leg.duration,
      line: { type: "LineString", coordinates: legLine(leg.steps, points[i], points[i + 1]) },
    };
  });
}

/** A leg's steps joined into one line, without doubling the point they meet at. */
function legLine(steps: unknown, from: Coord, to: Coord): Position[] {
  const line: Position[] = [];
  for (const step of Array.isArray(steps) ? steps : []) {
    const geometry = isRecord(step) ? step.geometry : undefined;
    const coords =
      isRecord(geometry) && Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    for (const c of coords) {
      if (!isPosition(c)) continue;
      const last = line[line.length - 1];
      if (last && last[0] === c[0] && last[1] === c[1]) continue;
      line.push([c[0], c[1]]);
    }
  }
  // A leg with no drawable steps still has two ends.
  return line.length >= 2 ? line : [lonLat(from), lonLat(to)];
}
