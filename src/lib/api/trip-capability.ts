// Does this server track trips (versions, deleted trips, user notes)?
//
// The web client can be deployed before or after the server, so every control
// that needs the new RPCs asks `useTripTracking()` first. "new" shows them;
// "old" and "unknown" leave today's UI exactly as it was.
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createClient, type Client } from "@connectrpc/connect";
import {
  ListTripVersionsRequestSchema,
  TripService,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { PaginationRequestSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/common/common_pb.js";
import { useAuth } from "~/contexts/AuthContext";
import { transport } from "../connect-transport";
import { useAppQuery } from "./authed-query";
import { tripCapabilityKey } from "./trip-capability-state";

export {
  dropTripCapability,
  noteTripTrackingUnimplemented,
  tripCapabilityKey,
} from "./trip-capability-state";

export type TripTracking = "new" | "old" | "unknown";

const OLD_RECHECK_MS = 5 * 60 * 1000;

const tripClient = createClient(TripService, transport);

/**
 * Ask the server whether it knows ListTripVersions, using an id that cannot
 * exist. An old server answers Unimplemented; a new one answers NotFound (or
 * another business error) because it got as far as looking. Anything else —
 * a dropped connection, a 5xx — says nothing about the server, so it throws
 * and nothing is cached.
 */
export async function probeTripTracking(
  client: Pick<Client<typeof TripService>, "listTripVersions"> = tripClient,
): Promise<"new" | "old"> {
  try {
    await client.listTripVersions(
      create(ListTripVersionsRequestSchema, {
        tripId: "00000000-0000-0000-0000-000000000000",
        pagination: create(PaginationRequestSchema, { page: 1, pageSize: 1 }),
      }),
    );
    return "new";
  } catch (err) {
    if (err instanceof ConnectError) {
      if (err.code === Code.Unimplemented) return "old";
      if (
        err.code === Code.NotFound ||
        err.code === Code.InvalidArgument ||
        err.code === Code.PermissionDenied ||
        err.code === Code.FailedPrecondition
      ) {
        return "new";
      }
    }
    throw err;
  }
}

/**
 * Whether the server tracks trips. "unknown" while the probe is loading or
 * failing and while signed out (the probe is never sent without a session).
 */
export function useTripTracking(): () => TripTracking {
  const { isAuthenticated } = useAuth();
  const query = useAppQuery(() => ({
    queryKey: tripCapabilityKey,
    enabled: isAuthenticated(),
    queryFn: () => probeTripTracking(),
    // A tracking server stays one for the life of the session; an old one may
    // be upgraded under an open tab, so look again after a while and on focus.
    staleTime: (q: { state: { data: unknown } }) =>
      q.state.data === "new" ? Infinity : OLD_RECHECK_MS,
    refetchOnWindowFocus: true,
  }));
  return () => {
    if (!isAuthenticated() || !query.isSuccess) return "unknown";
    return query.data === "new" || query.data === "old" ? query.data : "unknown";
  };
}
