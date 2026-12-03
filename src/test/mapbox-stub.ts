/**
 * A stand-in for Mapbox Directions, for tests that mount a page with the live
 * day in it. It answers every directions request with a straight leg per
 * pair of points, and lets nothing else through.
 */
import { vi } from "vite-plus/test";
import { TEST_MAPBOX_TOKEN } from "./no-network-setup";

export interface MapboxStub {
  /** Every directions request made, without its query. */
  requests: string[];
  /** Requests to anywhere else, and requests carrying another token. Must stay empty. */
  strays: string[];
}

const DIRECTIONS = "https://api.mapbox.com/directions/v5/mapbox/";

/** Replaces `fetch` until `vi.unstubAllGlobals()`. */
export function stubMapbox(): MapboxStub {
  return stubFetch();
}

/** Throws when anything but the stubbed Mapbox was asked, or another token was used. */
export function expectNoStrays(stub: MapboxStub): void {
  if (stub.strays.length > 0) {
    throw new Error(`Only the stubbed Mapbox may be asked:\n${stub.strays.join("\n")}`);
  }
}

function stubFetch(): MapboxStub {
  const stub: MapboxStub = { requests: [], strays: [] };
  const answer = (input: unknown) => {
    const url = new URL(String(input));
    const bare = `${url.origin}${url.pathname}`;
    if (
      !bare.startsWith(DIRECTIONS) ||
      url.searchParams.get("access_token") !== TEST_MAPBOX_TOKEN
    ) {
      stub.strays.push(bare);
      return Promise.reject(new TypeError(`Not stubbed: ${bare}`));
    }
    stub.requests.push(bare);
    const points = url.pathname
      .split("/")
      .at(-1)!
      .split(";")
      .map((pair) => pair.split(",").map(Number));
    const legs = points.slice(1).map((to, i) => ({
      distance: 500,
      duration: 400,
      steps: [{ geometry: { coordinates: [points[i], to] } }],
    }));
    return Promise.resolve(
      new Response(JSON.stringify({ code: "Ok", routes: [{ legs }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  };
  vi.stubGlobal("fetch", vi.fn(answer));
  return stub;
}
