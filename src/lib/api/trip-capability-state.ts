// The parts of the trip-tracking capability that need no auth context, so
// trips.ts can use them without pulling AuthContext (and the router) in.
import { Code, ConnectError } from "@connectrpc/connect";
import type { QueryClient } from "@tanstack/solid-query";

export const tripCapabilityKey = ["trips", "capability"] as const;

/**
 * Call from a catch block: an Unimplemented answer proves the server has no
 * trip tracking (it was rolled back, or this tab outlived a deploy), so flip
 * the cached capability to "old" now rather than at the next probe.
 */
export function noteTripTrackingUnimplemented(qc: QueryClient, err: unknown): boolean {
  if (!(err instanceof ConnectError) || err.code !== Code.Unimplemented) return false;
  qc.setQueryData(tripCapabilityKey, "old");
  return true;
}

/** Sign-out: the next account on this browser must not inherit this answer. */
export function dropTripCapability(qc: QueryClient): void {
  qc.removeQueries({ queryKey: tripCapabilityKey });
}
