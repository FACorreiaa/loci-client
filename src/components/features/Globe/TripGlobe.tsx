import { createMemo, Show } from "solid-js";
import { lazyChunk } from "~/lib/lazyChunk";
import type { GlobeLeg, GlobeNode } from "~/components/features/Map/Globe";
import type { Trip } from "~/lib/api/trips";
import { globeLegs, globeNodes } from "~/lib/trips/globe";

// Own lazy entry, so /trips only pays for the globe chunk and not for the POI
// map's clustering and popup code.
const GlobeComponent = lazyChunk(() => import("~/components/features/Map/Globe"));

interface TripGlobeProps {
  trips: Trip[];
  /** Highlighted leg. */
  selectedLegId?: string;
  onSelectNode?: (node: GlobeNode) => void;
  class?: string;
  /** Whole-planet framing, versus fitting to the plotted cities. */
  fitWorld?: boolean;
}

/**
 * Plots trips as cities and great-circle legs.
 *
 * Both come from data the trip already carries: TripDay.cityLat/cityLon for the
 * places, and the TripLeg from/to coordinates for the hops. Nothing is
 * synthesised between cities
 * that merely appear in the same trip — a trip with no recorded legs shows its
 * cities and no arcs, which is the truth about that trip. With nothing to plot
 * it draws nothing; `hasGlobeGeometry` tells the caller to drop its section too.
 */
export default function TripGlobe(props: TripGlobeProps) {
  const nodes = createMemo<GlobeNode[]>(() => globeNodes(props.trips));
  const legs = createMemo<GlobeLeg[]>(() => globeLegs(props.trips));

  return (
    <Show when={nodes().length > 0 || legs().length > 0}>
      <div class={`overflow-hidden rounded-2xl border border-border ${props.class ?? ""}`}>
        <GlobeComponent
          nodes={nodes()}
          legs={legs()}
          selectedLegId={props.selectedLegId}
          onSelectNode={props.onSelectNode}
          fitWorld={props.fitWorld ?? false}
        />
      </div>
    </Show>
  );
}
