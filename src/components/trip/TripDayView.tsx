import { Loading } from "solid-js";
import { lazyChunk } from "~/lib/lazyChunk";
import type { LiveDayProps } from "~/components/liveday/types";

// The screen and its map are their own chunk: a page that never shows a day
// never loads them. Only the types are imported here.
const LiveDay = lazyChunk(() => import("~/components/liveday/LiveDay"));

/**
 * A trip's live day, in the box a page gives it: everything under the top
 * bar. The screen needs a definite height (its map measures it).
 */
export default function TripDayView(
  props: LiveDayProps & {
    /** Signed in, a phone has the app's tab bar fixed at the bottom: end above it. */
    aboveTabBar?: boolean;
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
      <Loading fallback={<div class="h-full w-full animate-pulse bg-muted" aria-busy="true" />}>
        <LiveDay {...props} />
      </Loading>
    </div>
  );
}
