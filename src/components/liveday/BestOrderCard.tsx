import type { OrderSuggestion } from "@/lib/liveday/stop-order";
import type { LiveStop } from "@/lib/liveday/types";
import { formatDistance } from "./format";

export interface BestOrderCardProps {
  suggestion: OrderSuggestion;
  /** The day's stops, for their names. */
  stops: readonly LiveStop[];
  onUse: () => void;
  onKeep: () => void;
}

/**
 * The stops the route visits, in the suggested order: "Casa Milà → Sagrada
 * Família → La Boqueria". Stops it passes by (done, skipped, unplaced) are
 * left out.
 */
export function suggestedRoute(suggestion: OrderSuggestion, stops: readonly LiveStop[]): string {
  const onRoute = new Map(
    stops.filter((s) => s.status === "open" && s.position).map((s) => [s.id, s.name]),
  );
  return suggestion.order.flatMap((id) => onRoute.get(id) ?? []).join(" → ");
}

/**
 * A shorter order, shown before anything moves: what it saves, the order
 * itself, and the choice. Taking it is one reorder, like a drag.
 */
export default function BestOrderCard(props: BestOrderCardProps) {
  return (
    <div
      class="ld-card"
      data-inline
      role="region"
      aria-labelledby="ld-best-order-title"
      data-testid="ld-best-order-card"
    >
      <p class="font-coord text-[0.6875rem] uppercase tracking-wider text-muted-foreground">
        Best order
      </p>
      <p id="ld-best-order-title" class="mt-1 text-base font-semibold leading-snug">
        About {formatDistance(props.suggestion.savedMeters)} shorter
      </p>
      <p class="mt-1 text-sm leading-snug">{suggestedRoute(props.suggestion, props.stops)}</p>
      <p class="mt-1 text-xs text-muted-foreground">
        Measured in straight lines. Locked and timed stops keep their place.
      </p>
      <div class="mt-3 flex gap-2">
        <button
          type="button"
          class="ld-chip-btn ld-focus flex-1 justify-center"
          data-strong
          data-testid="ld-best-order-use"
          onClick={() => props.onUse()}
        >
          Use this order
        </button>
        <button
          type="button"
          class="ld-chip-btn ld-focus flex-1 justify-center"
          data-testid="ld-best-order-keep"
          onClick={() => props.onKeep()}
        >
          Keep mine
        </button>
      </div>
    </div>
  );
}
