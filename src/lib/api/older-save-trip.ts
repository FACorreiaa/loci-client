// Apart from itineraries.ts, which the results pages load: only the older save's page asks this.
import { useQueryClient } from "@tanstack/solid-query";
import { createClient } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import {
  ItineraryService,
  ConvertItineraryToTripRequestSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/itinerary/itinerary_pb.js";
import { transport } from "../connect-transport";
import { useAppQuery } from "./authed-query";
import { read, type MaybeAccessor } from "./shared";
import { tripKeys } from "./trip-keys";

const itineraryClient = createClient(ItineraryService, transport);

/** How long an older save waits to become a trip before it opens as it is. */
const CONVERT_TIMEOUT_MS = 8000;

/**
 * The trip an older save became, or null when it has none: its chat is gone,
 * its trip was deleted, or the server could not say. It asks the server to
 * build that trip, which is safe to repeat. It never fails: the save itself
 * can always be shown instead.
 */
export const useOlderSaveTrip = (id: MaybeAccessor<string>) => {
  const queryClient = useQueryClient();
  return useAppQuery(() => {
    const itineraryId = read(id);
    return {
      queryKey: ["older-save-trip", itineraryId],
      queryFn: async (): Promise<string | null> => {
        try {
          const res = await itineraryClient.convertItineraryToTrip(
            create(ConvertItineraryToTripRequestSchema, { itineraryId }),
            // A signal, not `timeoutMs`: that adds a header the API's CORS
            // rules do not allow.
            { signal: AbortSignal.timeout(CONVERT_TIMEOUT_MS) },
          );
          if (!res.tripId) return null;
          void queryClient.invalidateQueries({ queryKey: tripKeys.list() });
          return res.tripId;
        } catch {
          return null;
        }
      },
      // Asked again on every open: the trip may have been deleted since.
      gcTime: 0,
      staleTime: Infinity,
      retry: false,
      // With no connection it must fail, not wait for one.
      networkMode: "always",
      enabled: !!itineraryId,
    };
  });
};
