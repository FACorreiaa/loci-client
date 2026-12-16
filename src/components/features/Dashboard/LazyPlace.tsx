import { Loading, type Component } from "solid-js";
import { lazyChunk } from "~/lib/lazyChunk";
import type { PlaceDetailsProps } from "./PlaceDetails";
import type { PlaceBriefData } from "~/lib/api/placeBrief";

// The place hero and everything under it load as chunks of their own: the hero
// paints only once GetPlaceBrief has answered, so the chunks are fetched
// alongside that request (preloadPlaceChunks) and the home route does not
// carry them for a dashboard that has no place.
const Details = lazyChunk(() => import("./PlaceDetails"));
const Hero = lazyChunk(() => import("./PlaceHero").then((m) => ({ default: m.PlaceHero })));
const LocateBand = lazyChunk(() =>
  import("./PlaceHero").then((m) => ({ default: m.PlaceLocateBand })),
);

/** Starts loading the place chunks, for a dashboard that is about to have a place. */
export const preloadPlaceChunks = (): void => {
  void import("./PlaceHero");
  void import("./PlaceDetails");
};

export const PlaceHero: Component<{ brief: PlaceBriefData; now: Date }> = (props) => (
  <Loading>
    <Hero {...props} />
  </Loading>
);

export const PlaceLocateBand: Component<{
  onLocate: () => void;
  busy: boolean;
  error?: string;
}> = (props) => (
  <Loading>
    <LocateBand {...props} />
  </Loading>
);

// Its own Loading, so the chunk arriving never suspends the dashboard around it.
export const PlaceDetails: Component<PlaceDetailsProps> = (props) => (
  <Loading>
    <Details {...props} />
  </Loading>
);
