import { Show } from "solid-js";
import LazyPart, { PartMissing } from "~/components/LazyPart";
import TripDetailSkeleton from "~/components/trip/TripDetailSkeleton";
import TripViewSwitch from "~/components/trip/TripViewSwitch";
import type { TripPage } from "~/components/trip/TripOverview";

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
      failed={(error, retry) => (
        <>
          <Show when={props.page.hasDay()}>
            <TripViewSwitch class="mb-4" onDay={() => props.page.onDay()} />
          </Show>
          <PartMissing error={error} title="Couldn't load the overview." onRetry={retry} />
        </>
      )}
    >
      {(Overview) => <Overview page={props.page} />}
    </LazyPart>
  );
}
