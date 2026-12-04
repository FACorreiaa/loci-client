import { For, Show, createSignal, type Component } from "solid-js";
import type {
  ActionProposal,
  ConversationMessage,
} from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { mapTrip, type Trip } from "~/lib/api/trips";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  isReplanLimit,
  tripActionApi,
  tripActionErrorMessage,
  type TripActionApi,
} from "~/lib/api/trip-actions";
import { ProactiveCaption } from "./ProactiveCaption";
import { trackFlightClicked } from "~/lib/flights/analytics";

export interface TripActionCardProps {
  proposal: ActionProposal;
  /** The trip's current version; undefined until the trip has loaded. */
  baseVersion: bigint | undefined;
  /** The trip changed since the suggestion: the page refetches it. */
  onConflict?: (tripId: string) => void;
  /** ApplyTripAction succeeded: the trip as it now is, and the thread's confirmation. */
  onApplied: (trip: Trip | undefined, confirmation?: ConversationMessage) => void;
  onDismissed: () => void;
  /**
   * The trip is someone else's: this card is the caller's suggestion, which
   * waits for the trip's owner. It can only be taken back here.
   */
  suggestion?: boolean;
  /** Injected in tests. */
  api?: TripActionApi;
}

const pill =
  "h-9 rounded-full px-4 text-sm disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * A change the planner proposes to the trip this chat is about. Nothing
 * changes until Confirm (or a pick, for hotels); the server applies it once,
 * against the version the card was shown with.
 */
const TripActionCard: Component<TripActionCardProps> = (props) => {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  // The re-plan cap: the card stays, and also points at Pro.
  const [atLimit, setAtLimit] = createSignal(false);
  const api = () => props.api ?? tripActionApi;
  const kind = () => props.proposal.action?.kind.case;
  // Hotels found by a search, or the ones a comparison report looked at:
  // either way the options are stays and the traveller picks one.
  const pickOne = () => kind() === "searchHotels" || kind() === "chooseStay";
  const replacePlan = () => kind() === "replacePlan";
  const summary = () => {
    const action = props.proposal.action?.kind;
    if (props.proposal.summary || action?.case !== "replacePlan") return props.proposal.summary;
    return `Replace your plan with this: ${action.value.dayCount} days, ${action.value.stopCount} stops.`;
  };
  // Links come from the server, but only https ones ever become an href.
  const flightLinks = () => {
    const choice = props.proposal.options[0]?.choice;
    return choice?.case === "flight"
      ? choice.value.links.filter((l) => l.url.startsWith("https://"))
      : [];
  };
  /** The proposed search, for analytics: codes only, when the agent had them. */
  const flightSearch = () => {
    const choice = props.proposal.options[0]?.choice;
    if (choice?.case !== "flight") return undefined;
    const f = choice.value;
    return {
      origin: { name: f.origin?.name ?? "", iata: f.origin?.iata },
      destination: { name: f.destination?.name ?? "", iata: f.destination?.iata },
      departDate: f.departDate,
      passengers: f.passengers || 1,
    };
  };
  /** Nothing can be applied until the trip's version is known. */
  const waiting = () => props.baseVersion === undefined;
  const canConfirm = () =>
    !pickOne() && (kind() !== "searchFlights" || props.proposal.options.length > 0);

  const apply = async (optionIndex?: number) => {
    const baseVersion = props.baseVersion;
    if (busy() || baseVersion === undefined) return;
    setBusy(true);
    setError(null);
    setAtLimit(false);
    try {
      const res = await api().apply(props.proposal.id, optionIndex, baseVersion);
      props.onApplied(res.trip ? mapTrip(res.trip) : undefined, res.confirmation);
    } catch (err) {
      setError(tripActionErrorMessage(err));
      setAtLimit(isReplanLimit(err));
      // A stale trip: have the page refetch it, so the next card (or this
      // one, asked again) applies against the current version.
      if (
        err instanceof ConnectError &&
        err.code === Code.FailedPrecondition &&
        err.rawMessage.includes("version")
      ) {
        props.onConflict?.(props.proposal.tripId);
      }
      setBusy(false);
    }
  };

  const dismiss = async () => {
    if (busy()) return;
    setBusy(true);
    try {
      await api().dismiss(props.proposal.id);
    } catch {
      // Dismissing is a courtesy to the server; the card goes either way.
    }
    props.onDismissed();
  };

  return (
    <div class="flex justify-start" data-testid="trip-action">
      <div class="max-w-[94%] min-w-0 sm:max-w-[440px]">
        <ProactiveCaption label="Trip planner" />
        <section
          aria-label="Proposed trip change"
          class="rounded-2xl bg-[var(--muse-agent-bubble)] px-4 py-3 text-[var(--muse-text)]"
        >
          <p class="text-[15px] font-semibold leading-snug">{summary()}</p>

          <Show when={replacePlan()}>
            <p class="mt-1 text-[13px] text-[var(--muse-text-secondary)]">
              You can get your current plan back from History.
            </p>
          </Show>

          <Show when={props.suggestion}>
            <p class="mt-1 text-[13px] text-[var(--muse-text-secondary)]">
              Sent to the trip's planner. It's on the trip page for everyone to see.
            </p>
          </Show>

          <Show when={!props.suggestion && pickOne() && props.proposal.options.length > 0}>
            <ul class="mt-2 space-y-1">
              <For each={props.proposal.options}>
                {(o, i) => (
                  <li>
                    <button
                      type="button"
                      data-testid="trip-action-option"
                      disabled={busy() || waiting()}
                      onClick={() => apply(i())}
                      class="w-full rounded-xl bg-[var(--muse-pill)] px-3 py-2 text-left text-sm disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span class="font-medium">{o.label}</span>
                      <Show when={o.detail}>
                        <span class="block text-[12px] text-[var(--muse-text-secondary)]">
                          {o.detail}
                        </span>
                      </Show>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>

          <Show when={flightLinks().length > 0}>
            <div class="mt-2 flex flex-wrap gap-3">
              <For each={flightLinks()}>
                {(l) => (
                  <a
                    class="text-sm underline underline-offset-2"
                    href={l.url}
                    target="_blank"
                    rel={l.sponsored ? "sponsored noopener noreferrer" : "noopener noreferrer"}
                    onClick={() =>
                      trackFlightClicked(
                        "chat",
                        {
                          provider: l.provider,
                          label: l.label,
                          url: l.url,
                          sponsored: l.sponsored,
                        },
                        flightSearch(),
                      )
                    }
                  >
                    {l.label}
                  </a>
                )}
              </For>
            </div>
          </Show>

          <Show when={error()}>
            <p
              role="alert"
              class="mt-2 text-[13px] text-destructive"
              data-testid="trip-action-error"
            >
              {error()}
            </p>
          </Show>

          <Show when={atLimit()}>
            <a
              href="/pricing"
              data-testid="trip-action-plans"
              class="text-sm underline underline-offset-2"
            >
              See Pro plans
            </a>
          </Show>

          <div class="mt-3 flex flex-wrap gap-2">
            <Show when={!props.suggestion && canConfirm()}>
              <button
                type="button"
                data-testid="trip-action-confirm"
                disabled={busy() || waiting()}
                onClick={() => apply(kind() === "searchFlights" ? 0 : undefined)}
                class={`${pill} bg-[var(--muse-user-bubble)] font-semibold text-[var(--muse-user-text)]`}
              >
                {waiting()
                  ? "Loading trip…"
                  : busy()
                    ? "Updating…"
                    : kind() === "searchFlights"
                      ? "Save to trip"
                      : replacePlan()
                        ? "Replace plan"
                        : "Confirm"}
              </button>
            </Show>
            <button
              type="button"
              data-testid="trip-action-dismiss"
              disabled={busy()}
              onClick={dismiss}
              class={`${pill} bg-[var(--muse-pill)] font-medium text-[var(--muse-text)]`}
            >
              {props.suggestion ? "Take back" : replacePlan() ? "Keep my plan" : "Not now"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};

export default TripActionCard;
