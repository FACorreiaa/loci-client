import { Show, type Component } from "solid-js";

/**
 * A trip turn that ended without an answer. A type in a component file: `lib/`
 * modules take it with `import type`, so this card stays out of the static chunk.
 */
export interface TripNoticeData {
  kind: "edit_limit" | "in_flight" | "dropped";
  /** The server's words; empty for the fallback. */
  message: string;
}

export interface TripNoticeProps {
  notice: TripNoticeData;
  /** The same message was sent again as a search. */
  searchedInstead?: boolean;
  /**
   * Re-send the message as a search; false when the host could not take it
   * yet. Absent where there is no search (Ask Loci).
   */
  onSearchInstead?: () => boolean;
  /** Re-send the same request. */
  onRetry?: () => void;
}

const FALLBACK: Record<TripNoticeData["kind"], string> = {
  edit_limit:
    "You've used today's AI edits. You can still edit the trip by hand, or try again tomorrow.",
  in_flight: "Still working on your last message. Try again in a moment.",
  dropped: "The connection dropped before Loci answered. Try again.",
};

const pill =
  "inline-flex h-9 items-center rounded-full bg-[var(--muse-pill)] px-4 text-sm font-medium text-[var(--muse-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The edit cap, a send while one is still running, or a connection that dropped. */
const TripNotice: Component<TripNoticeProps> = (props) => {
  const limit = () => props.notice.kind === "edit_limit";
  return (
    <div class="flex justify-start" data-testid="trip-notice">
      <div class="max-w-[94%] min-w-0 sm:max-w-[440px]">
        <section
          aria-label="Trip edit notice"
          class="rounded-2xl bg-[var(--muse-agent-bubble)] px-4 py-3 text-[var(--muse-text)]"
        >
          <p class="text-[15px] leading-snug" role="status">
            {props.notice.message || FALLBACK[props.notice.kind]}
          </p>
          <div class="mt-3 flex flex-wrap items-center gap-2">
            <Show
              when={limit()}
              fallback={
                <Show when={props.onRetry}>
                  <button
                    type="button"
                    data-testid="trip-notice-retry"
                    onClick={() => props.onRetry?.()}
                    class={pill}
                  >
                    Try again
                  </button>
                </Show>
              }
            >
              <Show when={props.onSearchInstead}>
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
                    data-testid="trip-notice-search"
                    onClick={() => props.onSearchInstead?.()}
                    class={pill}
                  >
                    Search instead
                  </button>
                </Show>
              </Show>
              <a href="/pricing" data-testid="trip-notice-plans" class={pill}>
                See Pro plans
              </a>
            </Show>
          </div>
        </section>
      </div>
    </div>
  );
};

export default TripNotice;
