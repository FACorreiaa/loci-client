import { Show } from "solid-js";
import { AlertTriangle } from "~/ui/icons";
import LazyPart from "~/components/LazyPart";
import TripDetailSkeleton from "~/components/trip/TripDetailSkeleton";
import TripViewSwitch from "~/components/trip/TripViewSwitch";
import type { TripPage } from "~/components/trip/TripOverview";
import { isChunkLoadFailure } from "~/lib/lazyChunk";
import { Alert, AlertTitle } from "~/ui/alert";
import { Button } from "~/ui/button";

/**
 * Overview is its own chunk: a trip usually opens on its day, and most of the
 * page's code is only needed here. When it does not arrive, the way back to
 * the day stays.
 */
export default function TripOverviewView(props: {
  page: TripPage;
  /** The tests' own loader. */
  load?: () => Promise<typeof import("~/components/trip/TripOverview")>;
}) {
  return (
    <LazyPart
      load={() => (props.load ?? (() => import("~/components/trip/TripOverview")))()}
      loading={<TripDetailSkeleton />}
      failed={(error, retry) => {
        // Anything else is a fault in the page, for the page's own boundary.
        if (!isChunkLoadFailure(error)) throw error;
        return (
          <>
            <Show when={props.page.hasDay()}>
              <TripViewSwitch class="mb-4" onDay={() => props.page.onDay()} />
            </Show>
            <Alert variant="destructive" class="flex flex-wrap items-center gap-3">
              <AlertTriangle class="h-4 w-4" aria-hidden="true" />
              <AlertTitle class="mr-auto">Couldn't load the overview.</AlertTitle>
              <Button size="sm" variant="outline" onClick={retry}>
                Try again
              </Button>
            </Alert>
          </>
        );
      }}
    >
      {(Overview) => <Overview page={props.page} />}
    </LazyPart>
  );
}
