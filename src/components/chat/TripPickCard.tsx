import { For, Show, createEffect, type Component } from "solid-js";
import type { TripCandidate } from "~/lib/streaming/chatStream";

export interface TripPickCardProps {
  /** The server's question; empty when it sent none. */
  title: string;
  candidates: TripCandidate[];
  /**
   * The trip picked, set by the host when the pick is sent. The host clears it
   * when that send fails, and the rows open again.
   */
  pickedTripId?: string;
  /** Send the pick. False when the host could not take it yet: the rows stay open. */
  onPick: (tripId: string) => boolean;
}

const detail = (c: TripCandidate) =>
  [c.cityName, `${c.dayCount} ${c.dayCount === 1 ? "day" : "days"}`, c.savedAt ? "Saved" : "Draft"]
    .filter(Boolean)
    .join(" · ");

/** More than one trip fits the message: the traveller says which one. */
const TripPickCard: Component<TripPickCardProps> = (props) => {
  // Plain, not a signal: a second click in the same frame must see the first.
  let picked = false;
  createEffect(
    () => props.pickedTripId,
    (id) => {
      if (!id) picked = false;
    },
  );

  // Latched only once the host takes the pick: a refused tap leaves the rows usable.
  const pick = (tripId: string) => {
    if (picked || props.pickedTripId) return;
    if (props.onPick(tripId)) picked = true;
  };

  const pickedTitle = () => {
    const c = props.candidates.find((t) => t.tripId === props.pickedTripId);
    return c ? c.title || c.cityName : undefined;
  };

  return (
    <div class="flex justify-start" data-testid="trip-pick">
      <div class="max-w-[94%] min-w-0 sm:max-w-[440px]">
        <section
          aria-label="Choose a trip"
          class="rounded-2xl bg-[var(--muse-agent-bubble)] px-4 py-3 text-[var(--muse-text)]"
        >
          <p class="text-[15px] font-semibold leading-snug">
            {props.title || "Which trip do you mean?"}
          </p>
          <ul class="mt-2 space-y-1">
            <For each={props.candidates}>
              {(c) => (
                <li>
                  <button
                    type="button"
                    data-testid="trip-pick-row"
                    disabled={!!props.pickedTripId}
                    onClick={() => pick(c.tripId)}
                    class="w-full rounded-xl bg-[var(--muse-pill)] px-3 py-2 text-left text-sm disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span class="font-medium">{c.title}</span>
                    <span class="block text-[12px] text-[var(--muse-text-secondary)]">
                      {detail(c)}
                    </span>
                  </button>
                </li>
              )}
            </For>
          </ul>
          <Show when={pickedTitle()}>
            {(title) => (
              <p class="mt-2 text-[13px] text-[var(--muse-text-secondary)]" role="status">
                You picked {title()}.
              </p>
            )}
          </Show>
        </section>
      </div>
    </div>
  );
};

export default TripPickCard;
