// Locking a stop and "Best order" (SetStopLocked, SuggestStopOrder).
//
// The web client can be deployed before or after the server, so the day
// screen asks `useStopOrderSupport()` before it offers either. Its own module,
// so only the two pages with a day screen carry it.
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createClient, type Client } from "@connectrpc/connect";
import type { QueryClient } from "@tanstack/solid-query";
import {
  RoutePointSchema,
  RoutePositionSchema,
  SetStopLockedRequestSchema,
  SuggestStopOrderRequestSchema,
  TripService,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { useAuth } from "~/contexts/AuthContext";
import type { OrderAnswer, OrderRequest } from "../liveday/stop-order";
import type { Coord } from "../liveday/types";
import { transport } from "../connect-transport";
import { useAppQuery } from "./authed-query";
import { tripCapabilityKey } from "./trip-capability-state";
import { mapTrip, type Trip } from "./trips";

export type StopOrderSupport = "new" | "old" | "unknown";

/**
 * Under the trip-tracking key, so signing out (which drops that key and
 * everything under it) drops this answer too.
 */
export const stopOrderCapabilityKey = [...tripCapabilityKey, "stop-order"] as const;

const OLD_RECHECK_MS = 5 * 60 * 1000;

const tripClient = createClient(TripService, transport);

const position = (c: Coord) =>
  create(RoutePositionSchema, { latitude: c.latitude, longitude: c.longitude });

/** SetStopLocked. Resolves with the trip as saved. */
export async function setStopLocked(input: {
  tripId: string;
  stopId: string;
  locked: boolean;
  baseVersion: bigint;
}): Promise<Trip> {
  return mapTrip(await tripClient.setStopLocked(create(SetStopLockedRequestSchema, input)));
}

/** SuggestStopOrder. Saves nothing. */
export async function suggestStopOrder(request: OrderRequest): Promise<OrderAnswer> {
  const res = await tripClient.suggestStopOrder(
    create(SuggestStopOrderRequestSchema, {
      points: request.points.map((p) =>
        create(RoutePointSchema, {
          id: p.id,
          fixed: p.fixed,
          position: p.position ? position(p.position) : undefined,
        }),
      ),
      origin: request.origin ? position(request.origin) : undefined,
    }),
  );
  return {
    orderedIds: res.orderedIds,
    beforeMeters: res.beforeMeters,
    afterMeters: res.afterMeters,
  };
}

/**
 * Ask the server whether it knows SuggestStopOrder with an empty request. A
 * server that has it refuses the request (InvalidArgument: fewer than two
 * points, or Unauthenticated); one that does not answers Unimplemented.
 * Anything else, a dropped connection or a 5xx, says nothing about the
 * server, so it throws and nothing is cached.
 */
export async function probeStopOrder(
  client: Pick<Client<typeof TripService>, "suggestStopOrder"> = tripClient,
): Promise<"new" | "old"> {
  try {
    await client.suggestStopOrder(create(SuggestStopOrderRequestSchema, {}));
    return "new";
  } catch (err) {
    if (err instanceof ConnectError) {
      if (err.code === Code.Unimplemented) return "old";
      if (err.code === Code.InvalidArgument || err.code === Code.Unauthenticated) return "new";
    }
    throw err;
  }
}

/**
 * Call from a catch block: an Unimplemented answer proves the server has
 * neither call (it was rolled back, or this tab outlived a deploy), so hide
 * lock and Best order now rather than at the next probe.
 */
export function noteStopOrderUnimplemented(qc: QueryClient, err: unknown): boolean {
  if (!(err instanceof ConnectError) || err.code !== Code.Unimplemented) return false;
  qc.setQueryData(stopOrderCapabilityKey, "old");
  return true;
}

/**
 * Whether the server locks stops and suggests orders. "unknown" while the
 * probe is loading or failing and while signed out (no probe without a session).
 */
export function useStopOrderSupport(): () => StopOrderSupport {
  const { isAuthenticated } = useAuth();
  const query = useAppQuery(() => ({
    queryKey: stopOrderCapabilityKey,
    enabled: isAuthenticated(),
    queryFn: () => probeStopOrder(),
    // A server that has it keeps it for the session; an old one may be
    // upgraded under an open tab, so look again after a while and on focus.
    staleTime: (q: { state: { data: unknown } }) =>
      q.state.data === "new" ? Infinity : OLD_RECHECK_MS,
    refetchOnWindowFocus: true,
  }));
  return () => {
    if (!isAuthenticated() || !query.isSuccess) return "unknown";
    return query.data === "new" || query.data === "old" ? query.data : "unknown";
  };
}
