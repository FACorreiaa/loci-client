import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { LiveFix } from "~/contexts/LocationContext";
import { TAP_POSITION_TIMEOUT_MS, type TapPositionDeps, tapPosition } from "./tap-position";

const NOW = 1_800_000_000_000;

const fix = (ageMs: number): LiveFix => ({
  latitude: 38.72,
  longitude: -9.14,
  accuracy: 12,
  timestamp: NOW - ageMs,
});

function deps(over: Partial<TapPositionDeps> = {}): TapPositionDeps {
  return {
    liveFix: () => null,
    permission: vi.fn(async (): Promise<PermissionState | undefined> => "granted"),
    getCurrentPosition: vi.fn((ok: PositionCallback) =>
      ok({
        coords: { latitude: 1, longitude: 2, accuracy: 5 },
        timestamp: NOW,
      } as GeolocationPosition),
    ),
    now: () => NOW,
    ...over,
  };
}

describe("tapPosition", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a live fix under 60 s old is used without asking the device", async () => {
    const d = deps({ liveFix: () => fix(30_000) });
    expect(await tapPosition(d)).toEqual({ latitude: 38.72, longitude: -9.14 });
    expect(d.getCurrentPosition).not.toHaveBeenCalled();
    expect(d.permission).not.toHaveBeenCalled();
  });

  it("a live fix dated in the future is not used; the device is asked instead", async () => {
    const d = deps({ liveFix: () => fix(-5_000) });
    expect(await tapPosition(d)).toEqual({ latitude: 1, longitude: 2 });
    expect(d.getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  it("a stale live fix with permission granted asks the device once", async () => {
    const d = deps({ liveFix: () => fix(61_000) });
    expect(await tapPosition(d)).toEqual({ latitude: 1, longitude: 2 });
    expect(d.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.getCurrentPosition).mock.calls[0]?.[2]).toMatchObject({
      timeout: 3000,
      maximumAge: 60_000,
    });
  });

  it.each(["prompt", "denied", undefined] as const)(
    "permission %s never calls getCurrentPosition",
    async (state) => {
      const d = deps({ permission: async () => state });
      expect(await tapPosition(d)).toBeUndefined();
      expect(d.getCurrentPosition).not.toHaveBeenCalled();
    },
  );

  it("a device that never answers resolves to none after 3 s", async () => {
    const d = deps({ getCurrentPosition: vi.fn() });
    const result = tapPosition(d);
    await vi.advanceTimersByTimeAsync(TAP_POSITION_TIMEOUT_MS);
    expect(await result).toBeUndefined();
  });

  it("a device error resolves to none", async () => {
    const d = deps({
      getCurrentPosition: vi.fn((_ok: PositionCallback, err: PositionErrorCallback) =>
        err({ code: 1, message: "no" } as GeolocationPositionError),
      ),
    });
    expect(await tapPosition(d)).toBeUndefined();
  });

  it("a throwing permission lookup resolves to none", async () => {
    const d = deps({
      permission: async () => {
        throw new Error("x");
      },
    });
    expect(await tapPosition(d)).toBeUndefined();
  });

  it("returns coordinates only", async () => {
    const fromDevice = await tapPosition(deps());
    expect(Object.keys(fromDevice ?? {})).toEqual(["latitude", "longitude"]);
    const fromFix = await tapPosition(deps({ liveFix: () => fix(1000) }));
    expect(Object.keys(fromFix ?? {})).toEqual(["latitude", "longitude"]);
  });
});
