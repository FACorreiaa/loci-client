/* The app's LocationContext, read the way the live day needs it. */

import type { LocationContextValue } from "@/contexts/LocationContext";
import type { Fix } from "@/lib/liveday/arrival";
import type { LocationState } from "@/lib/liveday/origin";
import type { LiveLocation } from "./types";

export function locationFromContext(ctx: LocationContextValue): LiveLocation {
  const fix = (): Fix | null => ctx.liveFix() ?? ctx.userLocation();
  const state = (): LocationState => {
    if (ctx.permissionStatus() === "denied") return { status: "denied" };
    const at = fix();
    if (at) return { status: "granted", position: at };
    if (ctx.permissionStatus() === "granted" || ctx.isWatching() || ctx.isLoadingLocation()) {
      return { status: "locating" };
    }
    return { status: "unavailable" };
  };
  return { state, fix, watch: (opts) => ctx.watchLocation(opts) };
}
