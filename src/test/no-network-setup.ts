/**
 * No test reaches the network, and no test sees a real key.
 *
 * `fetch` is replaced for every test by one that records the call and
 * rejects. Code under test usually swallows that rejection (a route that
 * could not be fetched is drawn as an estimate), so the rejection alone would
 * let the test pass: the recorded call fails it afterwards instead.
 *
 * A test that means to exercise a request stubs `fetch` itself
 * (`vi.stubGlobal("fetch", ...)`) or, better, hands the code a fake through
 * its own parameters. Either way nothing leaves the machine.
 */
import { afterEach, beforeEach } from "vite-plus/test";

/** What vitest.config.ts puts in place of the real key. Never a working one. */
export const TEST_MAPBOX_TOKEN = "pk.test-not-a-real-token";

const reached: string[] = [];

const urlOf = (input: unknown): string => {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (typeof input === "object" && input !== null && "url" in input) return String(input.url);
  return String(input);
};

/** Query strings carry tokens and positions: the failure names the host and path only. */
const withoutQuery = (url: string) => url.split("?")[0];

const blocked = (input: unknown): Promise<never> => {
  const url = withoutQuery(urlOf(input));
  reached.push(url);
  return Promise.reject(new TypeError(`A test tried to reach the network: ${url}`));
};

const install = () => {
  for (const target of new Set<unknown>([
    globalThis,
    typeof window === "undefined" ? undefined : window,
  ])) {
    if (!target) continue;
    Object.defineProperty(target, "fetch", { value: blocked, writable: true, configurable: true });
  }
};

install();

beforeEach(() => {
  reached.length = 0;
  install();
  // The local .env holds the real Mapbox key; the config overrides it. If that
  // ever stops working, every test says so before anything can use the key.
  if (import.meta.env.VITE_MAPBOX_API_KEY !== TEST_MAPBOX_TOKEN) {
    throw new Error("Tests must run with the fake Mapbox token from vitest.config.ts");
  }
});

afterEach(() => {
  const calls = [...reached];
  reached.length = 0;
  if (calls.length > 0) {
    throw new Error(
      `A test must not reach the network; stub the request instead:\n${calls.join("\n")}`,
    );
  }
});
