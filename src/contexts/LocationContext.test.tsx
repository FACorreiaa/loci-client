// @vitest-environment happy-dom
//
// The live watch: only while someone holds it, and never a permission prompt
// that a tap did not ask for.

import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { LocationProvider, useUserLocation, type LocationContextValue } from "./LocationContext";

type Success = (p: GeolocationPosition) => void;
type Failure = (e: { code: number }) => void;

const geo = {
  getCurrentPosition: vi.fn(),
  watchPosition: vi.fn<(ok: Success, fail: Failure) => number>(() => 7),
  clearWatch: vi.fn(),
};

let permission: { state: string; onchange: (() => void) | null };
let ctx: LocationContextValue;
let host: HTMLDivElement;
let dispose: () => void;

const Grab = () => {
  ctx = useUserLocation();
  return null;
};

const mount = async (state: string) => {
  permission = { state, onchange: null };
  Object.defineProperty(navigator, "geolocation", { value: geo, configurable: true });
  Object.defineProperty(navigator, "permissions", {
    value: { query: () => Promise.resolve(permission) },
    configurable: true,
  });
  dispose = render(
    () => (
      <LocationProvider>
        <Grab />
      </LocationProvider>
    ),
    host,
  );
  flush();
  // The permission query answers a tick later.
  await Promise.resolve();
  await Promise.resolve();
  flush();
};

beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  host.remove();
});

describe("LocationProvider live watch", () => {
  it("asks the device for nothing on load when permission was never given", async () => {
    await mount("prompt");
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    expect(geo.watchPosition).not.toHaveBeenCalled();
  });

  it("does not start a watch without a tap while permission is not granted", async () => {
    await mount("prompt");
    const release = ctx.watchLocation();
    expect(geo.watchPosition).not.toHaveBeenCalled();
    release();
  });

  it("starts on a tap, and stops when the last holder lets go", async () => {
    await mount("prompt");
    const first = ctx.watchLocation({ prompt: true });
    const second = ctx.watchLocation();
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    first();
    expect(geo.clearWatch).not.toHaveBeenCalled();
    second();
    second();
    expect(geo.clearWatch).toHaveBeenCalledTimes(1);
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
  });

  it("starts by itself when permission is already granted, and reports fixes", async () => {
    await mount("granted");
    const release = ctx.watchLocation();
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    const [ok] = geo.watchPosition.mock.calls[0];
    ok({
      coords: { latitude: 41.4, longitude: 2.17, accuracy: 12 },
      timestamp: 1000,
    } as GeolocationPosition);
    flush();
    expect(ctx.liveFix()).toEqual({
      latitude: 41.4,
      longitude: 2.17,
      accuracy: 12,
      timestamp: 1000,
    });
    release();
    flush();
    expect(ctx.liveFix()).toBeNull();
  });

  it("starts a waiting watch when permission is granted later", async () => {
    await mount("prompt");
    const release = ctx.watchLocation();
    permission.state = "granted";
    permission.onchange?.();
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    release();
  });

  it("gives up the watch when the traveller denies it", async () => {
    await mount("prompt");
    const release = ctx.watchLocation({ prompt: true });
    const [, fail] = geo.watchPosition.mock.calls[0];
    fail({ code: 1 });
    flush();
    expect(ctx.permissionStatus()).toBe("denied");
    expect(geo.clearWatch).toHaveBeenCalledTimes(1);
    release();
  });

  it("stops the watch when the app goes away while someone still holds it", async () => {
    await mount("granted");
    ctx.watchLocation();
    flush();
    expect(ctx.isWatching()).toBe(true);
    // Solid 2.0.5 refuses a signal write made from `onCleanup`, so this throws
    // if the watch is ever stopped from there again.
    expect(() => dispose()).not.toThrow();
    expect(geo.clearWatch).toHaveBeenCalledExactlyOnceWith(7);
  });
});
