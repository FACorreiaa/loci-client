// Everything about the hero's place that sits below the fold: the days ahead,
// places worth seeing and what people eat. Its own chunk (LazyPlace),
// so the home route does not pay for it before a place is known.
import { Show } from "solid-js";
import type { PlaceBriefData } from "~/lib/api/placeBrief";
import { usePlaceHighlights } from "~/lib/api/placeBrief";
import ForecastRow from "./ForecastRow";
import PlaceHighlights from "./PlaceHighlights";
import LocalFoods from "./LocalFoods";

export interface PlaceDetailsProps {
  brief: PlaceBriefData;
  now: Date;
  /** The traveller's own fix, in the device tier only: bearings on highlights. */
  from?: { latitude: number; longitude: number };
}

export default function PlaceDetails(props: PlaceDetailsProps) {
  const highlights = usePlaceHighlights(() => props.brief.city.id);
  return (
    <>
      <ForecastRow brief={props.brief} now={props.now} />
      <Show when={highlights.data}>
        {(h) => <PlaceHighlights city={props.brief.city.name} highlights={h()} from={props.from} />}
      </Show>
      <LocalFoods city={props.brief.city.name} />
    </>
  );
}
