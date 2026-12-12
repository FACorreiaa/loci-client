import { Show } from "solid-js";
import type { DayPlace, DayPlaceKind } from "@/lib/liveday/day-places";

const KIND_LABEL: Record<DayPlaceKind, string> = {
  food: "Food and drink",
  sight: "Sight",
  hotel: "Hotel",
};

export interface PlaceCardProps {
  place: DayPlace;
  /** What it adds to the day's walk ("~6 min"), when that can be told. */
  extra?: string;
  /** The stop it would follow, by name. */
  afterName?: string;
  /** Unset: the traveller may not add stops here (read only, offline). */
  onAdd?: () => void;
  /** Hotels only: make it where the day's route starts. */
  onStartHere?: () => void;
  onClose: () => void;
}

/**
 * One of the search's other places, picked on the map: what it is, what it
 * would cost the day, and what can be done with it.
 */
export default function PlaceCard(props: PlaceCardProps) {
  return (
    <div class="ld-card" role="group" aria-labelledby="ld-place-title" data-testid="ld-place-card">
      <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {KIND_LABEL[props.place.kind]}
      </p>
      <p id="ld-place-title" class="mt-1 text-base font-semibold leading-snug">
        {props.place.name}
      </p>
      <Show when={props.onAdd && props.extra}>
        <p class="mt-1 text-xs text-muted-foreground" data-testid="ld-place-extra">
          Adds {props.extra} walk
          <Show when={props.afterName}>{(name) => <>, after {name()}</>}</Show>.
        </p>
      </Show>
      <div class="mt-3 flex flex-wrap gap-2">
        <Show when={props.onAdd}>
          {(add) => (
            <button
              type="button"
              class="ld-chip-btn ld-focus flex-1 justify-center"
              data-strong
              data-testid="ld-place-add"
              onClick={() => add()()}
            >
              Add to this day
            </button>
          )}
        </Show>
        <Show when={props.onStartHere}>
          {(start) => (
            <button
              type="button"
              class="ld-chip-btn ld-focus flex-1 justify-center"
              data-testid="ld-place-start"
              onClick={() => start()()}
            >
              Start the day here
            </button>
          )}
        </Show>
        <button
          type="button"
          class="ld-chip-btn ld-focus flex-none"
          aria-label={`Close ${props.place.name}`}
          onClick={() => props.onClose()}
        >
          Close
        </button>
      </div>
    </div>
  );
}
