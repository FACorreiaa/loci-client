import type { Component } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import type { ActionProposal } from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { tripKeys, useTrip } from "~/lib/api/trips";
import type { TripActionApi } from "~/lib/api/trip-actions";
import TripActionCard, { type TripActionCardProps } from "./TripActionCard";

export interface BoundTripActionCardProps {
  proposal: ActionProposal;
  onApplied: TripActionCardProps["onApplied"];
  onDismissed: () => void;
  /** Injected in tests; passed through to TripActionCard. */
  api?: TripActionApi;
}

/**
 * A proposal for a trip the surface does not hold: the card reads that trip
 * itself, and applies against its version.
 */
const BoundTripActionCard: Component<BoundTripActionCardProps> = (props) => {
  const qc = useQueryClient();
  const trip = useTrip(() => props.proposal.tripId);
  // The offline copy useTrip shows first may be older than the server's trip:
  // applying against it would only come back as a version conflict.
  const baseVersion = () => (trip.isPlaceholderData ? undefined : trip.data?.version);
  return (
    <div data-testid="bound-trip-action">
      <TripActionCard
        proposal={props.proposal}
        baseVersion={baseVersion()}
        suggestion={!!trip.data?.owner}
        onConflict={(id) => void qc.invalidateQueries({ queryKey: tripKeys.detail(id) })}
        onApplied={props.onApplied}
        onDismissed={props.onDismissed}
        api={props.api}
      />
    </div>
  );
};

export default BoundTripActionCard;
