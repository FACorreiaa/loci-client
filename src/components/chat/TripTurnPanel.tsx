import { For, Show, createEffect, createSignal, type Component } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import { rememberTrip } from "~/lib/api/trips";
import { HANDLED_MESSAGE, type TripTurn } from "~/lib/chat/trip-turn";
// Static here: the panel is itself loaded only through LazyTripCards, so the
// cards stay out of the routes that mount it, and load with it in one go.
import BoundTripActionCard from "./BoundTripActionCard";
import TripEditCard from "./TripEditCard";
import TripNotice from "./TripNotice";
import TripPickCard from "./TripPickCard";

export interface TripTurnPanelProps {
  turn: TripTurn;
  /** Send the message again as a search, with no trip. */
  onSearchInstead: () => void;
  /** Send the message again about the trip picked. */
  onPick: (tripId: string) => void;
  /** Send the request that failed again, with the same id. */
  onRetry: () => void;
}

const PROPOSALS_LINE = "Here's what I can change on your trip — confirm the ones you want.";

const line =
  "max-w-[94%] rounded-2xl bg-[var(--muse-agent-bubble)] px-4 py-3 text-[15px] leading-snug text-[var(--muse-text)] sm:max-w-[440px]";

/**
 * A search box's trip turn, under the box: the edit, pick and notice cards,
 * then the changes it proposes. The box's counterpart of the chat thread.
 */
const TripTurnPanel: Component<TripTurnPanelProps> = (props) => {
  const qc = useQueryClient();

  // Applied and dismissed proposals leave the panel.
  const [gone, setGone] = createSignal<ReadonlySet<string>>(new Set());
  const proposals = () => props.turn.proposals.filter((p) => !gone().has(p.id));
  const drop = (id: string) => setGone((prev) => new Set(prev).add(id));

  // Plain, not signals: a second tap in the same frame must see the first.
  // Each opens again when the box clears what it was set for.
  let searched = false;
  createEffect(
    () => props.turn.searchedInstead,
    (s) => {
      if (!s) searched = false;
    },
  );
  const searchInstead = () => {
    if (searched || props.turn.searchedInstead) return;
    searched = true;
    props.onSearchInstead();
  };

  let picked = false;
  createEffect(
    () => props.turn.pick?.pickedTripId,
    (id) => {
      if (!id) picked = false;
    },
  );
  const pick = (tripId: string) => {
    if (picked || props.turn.pick?.pickedTripId) return;
    picked = true;
    props.onPick(tripId);
  };

  const nothingElse = () =>
    !props.turn.edit && !props.turn.pick && !props.turn.notice && props.turn.proposals.length === 0;

  return (
    <div class="mt-4 space-y-3" data-testid="trip-turn-panel">
      <Show when={props.turn.edit}>
        {(view) => (
          <TripEditCard
            view={view()}
            searchedInstead={props.turn.searchedInstead}
            onSearchInstead={searchInstead}
          />
        )}
      </Show>
      <Show when={props.turn.pick}>
        {(p) => (
          <TripPickCard
            title={p().title}
            candidates={p().candidates}
            pickedTripId={p().pickedTripId}
            onPick={pick}
          />
        )}
      </Show>
      <Show when={props.turn.notice}>
        {(notice) => (
          <TripNotice
            notice={notice()}
            searchedInstead={props.turn.searchedInstead}
            onSearchInstead={searchInstead}
            onRetry={() => props.onRetry()}
          />
        )}
      </Show>
      <Show when={proposals().length > 0}>
        <p class={line}>{PROPOSALS_LINE}</p>
        <For each={proposals()}>
          {(proposal) => (
            <BoundTripActionCard
              proposal={proposal}
              onApplied={(trip) => {
                if (trip) rememberTrip(qc, trip);
                drop(proposal.id);
              }}
              onDismissed={() => drop(proposal.id)}
            />
          )}
        </For>
      </Show>
      <Show when={nothingElse()}>
        <p class={line} role="status">
          {HANDLED_MESSAGE}
        </p>
      </Show>
    </div>
  );
};

export default TripTurnPanel;
