import type { LiveFix } from "~/contexts/LocationContext";

/** A live fix this young is used as is, without asking the device. */
export const LIVE_FIX_MAX_AGE_MS = 60_000;
/** How long a chip tap waits for the device before sending no position. */
export const TAP_POSITION_TIMEOUT_MS = 3_000;

/** Coordinates only: no accuracy and no timestamp leave this module. */
export interface TapCoords {
  latitude: number;
  longitude: number;
}

export interface TapPositionDeps {
  liveFix: () => LiveFix | null;
  permission: () => Promise<PermissionState | undefined>;
  getCurrentPosition: (
    ok: PositionCallback,
    err: PositionErrorCallback,
    opts: PositionOptions,
  ) => void;
  now: () => number;
}

/** The browser's own answers. A missing API or a thrown error means "no answer". */
export function browserTapDeps(liveFix: () => LiveFix | null): TapPositionDeps {
  return {
    liveFix,
    permission: async () => {
      try {
        const status = await navigator.permissions?.query({ name: "geolocation" });
        return status?.state;
      } catch {
        return undefined;
      }
    },
    getCurrentPosition: (ok, err, opts) => {
      if (!("geolocation" in navigator)) {
        err({ code: 2, message: "unsupported" } as GeolocationPositionError);
        return;
      }
      navigator.geolocation.getCurrentPosition(ok, err, opts);
    },
    now: () => Date.now(),
  };
}

/**
 * The position at the moment a chip is tapped. A fresh live fix first; else one
 * device read, and only when permission is already granted, so a chip never
 * prompts. Never rejects; anything short of coordinates is `undefined`.
 */
export async function tapPosition(deps: TapPositionDeps): Promise<TapCoords | undefined> {
  try {
    const fix = deps.liveFix();
    const age = fix ? deps.now() - fix.timestamp : -1;
    // A fix dated in the future (a clock that jumped) is not trusted.
    if (fix && age >= 0 && age < LIVE_FIX_MAX_AGE_MS) {
      return { latitude: fix.latitude, longitude: fix.longitude };
    }
    if ((await deps.permission()) !== "granted") return undefined;
    return await readDevice(deps);
  } catch {
    return undefined;
  }
}

function readDevice(deps: TapPositionDeps): Promise<TapCoords | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), TAP_POSITION_TIMEOUT_MS);
    const done = (value: TapCoords | undefined) => {
      clearTimeout(timer);
      resolve(value);
    };
    try {
      deps.getCurrentPosition(
        (pos) => done({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => done(undefined),
        { timeout: TAP_POSITION_TIMEOUT_MS, maximumAge: LIVE_FIX_MAX_AGE_MS },
      );
    } catch {
      done(undefined);
    }
  });
}
