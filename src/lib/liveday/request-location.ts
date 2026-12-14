/* The position a chat send carries: a real one, or none. */

import type { LocationContextValue } from "@/contexts/LocationContext";

/**
 * Read when a message is sent, not once as a hook is set up: a position that
 * arrives after the page opened is then the one the request uses. The live
 * fix wins over the position read at load. With neither, there is no position
 * and the server falls back to the search profile's.
 */
export function requestLocation(
  ctx: Pick<LocationContextValue, "liveFix" | "userLocation">,
): { userLat: number; userLon: number } | undefined {
  const at = ctx.liveFix() ?? ctx.userLocation();
  return at ? { userLat: at.latitude, userLon: at.longitude } : undefined;
}
