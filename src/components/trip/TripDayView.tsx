import { Show } from "solid-js";
import LazyPart, { PartMissing } from "~/components/LazyPart";
import type { LiveDayProps } from "~/components/liveday/types";
import { Button } from "~/ui/button";

/**
 * A trip's live day, in the box a page gives it: everything under the top
 * bar. The screen needs a definite height (its map measures it).
 *
 * The screen and its map are their own chunk: a page that never shows a day
 * never loads them (only the types are imported here). When the chunk does
 * not arrive, the page stays, with the way to Overview.
 */
export default function TripDayView(
  props: LiveDayProps & {
    /** Signed in, a phone has the app's tab bar fixed at the bottom: end above it. */
    aboveTabBar?: boolean;
    /** The tests' own loader. */
    load?: () => Promise<typeof import("~/components/liveday/LiveDay")>;
  },
) {
  return (
    <div
      class={
        props.aboveTabBar
          ? "h-[calc(100dvh-4rem-5rem)] w-full md:h-[calc(100dvh-4rem)]"
          : "h-[calc(100dvh-4rem)] w-full"
      }
      data-testid="trip-day"
    >
      <LazyPart
        load={() => (props.load ?? (() => import("~/components/liveday/LiveDay")))()}
        loading={<div class="h-full w-full animate-pulse bg-muted" aria-busy="true" />}
        failed={(error, retry) => (
          <div class="mx-auto max-w-5xl px-4 py-8 sm:px-6">
            <PartMissing error={error} title="Couldn't load the day." onRetry={retry} />
            <Show when={props.onOverview}>
              <Button class="mt-4" variant="outline" onClick={() => props.onOverview?.()}>
                Show the overview
              </Button>
            </Show>
          </div>
        )}
      >
        {(LiveDay) => <LiveDay {...props} />}
      </LazyPart>
    </div>
  );
}
