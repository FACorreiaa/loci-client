import { describe, expect, it } from "vite-plus/test";
import { directionsUrl } from "./liveday/directions";
import { API_CACHE_PATTERN } from "./sw-api-cache";

const kept = (url: string) => API_CACHE_PATTERN.test(url);

describe("what the service worker keeps of API answers", () => {
  it("keeps Lugarly's own API", () => {
    expect(kept("https://api.lociai.fyi/v1/recaps/abc/image.png")).toBe(true);
    expect(kept("https://api-staging.lociai.fyi/v1/recaps/abc/image.png")).toBe(true);
  });

  it("never keeps a Mapbox address: it holds the traveller's position and the token", () => {
    const route = directionsUrl(
      [
        { latitude: 38.71, longitude: -9.14 },
        { latitude: 38.72, longitude: -9.13 },
      ],
      "walk",
      "pk.some-token",
    );
    expect(route).toMatch(/^https:\/\/api\.mapbox\.com\//);
    expect(kept(route)).toBe(false);
    expect(kept("https://api.mapbox.com/styles/v1/mapbox/standard?access_token=pk.x")).toBe(false);
  });

  it("keeps nothing from other hosts that merely begin with api", () => {
    for (const url of [
      "https://api.example.com/x",
      "https://apis.google.com/js/api.js",
      "https://api.lociai.fyi.example.com/x",
      "https://example.com/?u=https://api.lociai.fyi/",
    ]) {
      expect(kept(url), url).toBe(false);
    }
  });
});
