import { For, Show, onFlush, type Component } from "solid-js";
import { FIX_STALE_UNDO } from "~/lib/fixday/stale-copy";
import { queryClient } from "~/lib/query-client";
import { undoStatus, undoTripEdit } from "~/lib/trips/apply-trip-edit";
import {
  stopLine,
  unresolvedLine,
  type EditedStop,
  type TripEditState,
  type TripEditView,
  type UnresolvedLine,
} from "~/lib/trips/trip-edit";

export interface TripEditCardProps {
  view: TripEditView;
  /** The same message was sent again as a search; this card stays. */
  searchedInstead?: boolean;
  /**
   * Re-send the message as a search; false when the host could not take it
   * yet. Absent where there is no search (Ask Loci).
   */
  onSearchInstead?: () => boolean;
  /** Open trip was clicked: the host is about to be left. */
  onNavigate?: () => void;
  /** Injected in tests. */
  undo?: (view: TripEditView) => Promise<void>;
}

const TITLES: Record<Exclude<TripEditState, "failed">, string> = {
  applied: "Trip updated",
  unchanged: "Nothing to change",
  not_found: "Couldn't find those places",
};

const pill =
  "inline-flex h-9 items-center rounded-full px-4 text-sm disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const secondaryPill = `${pill} bg-[var(--muse-pill)] font-medium text-[var(--muse-text)]`;
const note = "mt-1 text-[13px] text-[var(--muse-text-secondary)]";

const StopList: Component<{ label: string; stops: EditedStop[] }> = (props) => (
  <Show when={props.stops.length > 0}>
    <p class="mt-2 text-[12px] font-semibold text-[var(--muse-text-secondary)]">{props.label}</p>
    <ul class="mt-0.5 space-y-0.5 text-[14px]">
      <For each={props.stops}>{(s) => <li>{stopLine(s)}</li>}</For>
    </ul>
  </Show>
);

const UnresolvedList: Component<{ places: UnresolvedLine[] }> = (props) => (
  <ul class="mt-1 space-y-0.5 text-[14px]">
    <For each={props.places}>{(u) => <li>{unresolvedLine(u)}</li>}</For>
  </ul>
);

const defaultUndo = (view: TripEditView) => undoTripEdit(queryClient, view);

/**
 * What an AI edit did to a trip, shown where the message was typed. The app
 * never navigates on an edit: Open trip is the traveller's own choice.
 */
const TripEditCard: Component<TripEditCardProps> = (props) => {
  const state = () => props.view.state;
  const status = () => undoStatus(props.view);
  /** Undo has run its course: only Open trip is left. */
  const settled = () => status() === "undone" || status() === "stale";
  const canUndo = () => props.view.canUndo && !settled();
  const showSearch = () => !!props.onSearchInstead && !settled();
  const searchFirst = () => state() === "failed" || state() === "not_found";

  // Runs from the link's click, in the same frame as the navigation it starts.
  // On its own flush the write lands at once; made directly, it would be held
  // until the new page has loaded.
  const leaveForTrip = () => {
    onFlush(() => {
      props.onNavigate?.();
    });
  };

  const runUndo = () => {
    void (props.undo ?? defaultUndo)(props.view);
  };

  const SearchSlot: Component = () => (
    <Show when={showSearch()}>
      <Show
        when={!props.searchedInstead}
        fallback={
          <span class="inline-flex h-9 items-center px-2 text-sm text-[var(--muse-text-secondary)]">
            Searched instead
          </span>
        }
      >
        <button
          type="button"
          data-testid="trip-edit-search"
          onClick={() => props.onSearchInstead?.()}
          class={secondaryPill}
        >
          Search instead
        </button>
      </Show>
    </Show>
  );

  return (
    <div class="flex justify-start" data-testid="trip-edit">
      <div class="max-w-[94%] min-w-0 sm:max-w-[440px]">
        <section
          aria-label="Trip edit"
          class="rounded-2xl bg-[var(--muse-agent-bubble)] px-4 py-3 text-[var(--muse-text)]"
        >
          <Show
            when={state() !== "failed"}
            fallback={<p class="text-[15px] font-semibold leading-snug">{props.view.summary}</p>}
          >
            <p class="text-[15px] font-semibold leading-snug">
              {TITLES[state() as Exclude<TripEditState, "failed">]}
            </p>
            <Show when={state() === "applied" && props.view.tripTitle}>
              <p class={note}>{props.view.tripTitle}</p>
            </Show>
            <Show when={state() === "not_found"}>
              <UnresolvedList places={props.view.unresolved} />
              <p class="mt-1 text-[14px]">Nothing was changed.</p>
            </Show>
            <Show when={props.view.summary}>
              <p class="mt-1 text-[14px]">{props.view.summary}</p>
            </Show>
            <Show when={state() === "applied"}>
              <StopList label="Added" stops={props.view.added} />
              <StopList label="Changed" stops={props.view.changed} />
              <Show when={props.view.unresolved.length > 0}>
                <p class="mt-2 text-[12px] font-semibold text-[var(--muse-text-secondary)]">
                  Couldn't find
                </p>
                <UnresolvedList places={props.view.unresolved} />
                <p class={note}>
                  These weren't added. Check the spelling, or add them on the trip page.
                </p>
              </Show>
            </Show>
          </Show>

          <Show when={props.view.awaitsOwner}>
            <p class={note}>
              You're a co-planner on this trip, so your changes go to the owner as suggestions.
            </p>
          </Show>

          <Show when={props.view.canUndo}>
            <Show when={status() === "undone"}>
              <p class="mt-2 text-[14px]" role="status">
                Undone. Your trip is back to how it was.
              </p>
            </Show>
            <Show when={status() === "stale"}>
              <p class="mt-2 text-[14px]" role="status">
                {/* A fix's stale line is the one its toast shows. */}
                {props.view.fix
                  ? FIX_STALE_UNDO
                  : "This trip has changed since, so Undo can't put it back. Open History on the trip to restore an earlier version."}
              </p>
            </Show>
            <Show when={status() === "failed"}>
              <p class="mt-2 text-[13px] text-destructive" role="alert">
                Couldn't undo. Try again.
              </p>
            </Show>
          </Show>

          <Show when={props.searchedInstead && canUndo()}>
            <p class={note}>Your trip keeps this change. Undo it if you didn't want it.</p>
          </Show>

          <div class="mt-3 flex flex-wrap items-center gap-2">
            <Show when={searchFirst()}>
              <SearchSlot />
            </Show>
            <Show when={state() !== "failed"}>
              <a
                href={`/trips/${props.view.tripId}?view=overview`}
                data-testid="trip-edit-open"
                onClick={leaveForTrip}
                class={`${pill} bg-[var(--muse-user-bubble)] font-semibold text-[var(--muse-user-text)]`}
              >
                Open trip
              </a>
            </Show>
            <Show when={canUndo()}>
              <button
                type="button"
                data-testid="trip-edit-undo"
                disabled={status() === "undoing"}
                onClick={runUndo}
                class={secondaryPill}
              >
                {status() === "undoing" ? "Undoing…" : "Undo"}
              </button>
            </Show>
            <Show when={!searchFirst()}>
              <SearchSlot />
            </Show>
          </div>
        </section>
      </div>
    </div>
  );
};

export default TripEditCard;
