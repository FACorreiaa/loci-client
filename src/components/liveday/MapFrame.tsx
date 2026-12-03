import type { Component } from "solid-js";
import type { JSX } from "@solidjs/web";
import { MapUnavailable } from "~/components/features/Map/MapErrorBoundary";
import LazyPart from "~/components/LazyPart";
import { logger } from "~/lib/logger";

/**
 * The map's place on the day screen, whether or not the map's code arrives:
 * the list beside it goes on working, and "Try again" asks for it once more.
 */
// The constraint mirrors solid-js `lazy`: narrowing it would reject the map.
// oxlint-disable-next-line @typescript-eslint/no-explicit-any
export default function MapFrame<T extends Component<any>>(props: {
  load: () => Promise<{ default: T }>;
  children: (Map: T) => JSX.Element;
}): JSX.Element {
  return (
    <LazyPart
      load={props.load}
      loading={<div class="ld-skeleton h-full w-full" />}
      failed={(error, retry) => {
        logger.warn("[liveday] the map did not load", error);
        return <MapUnavailable reason="init_failed" class="rounded-none" onRetry={retry} />;
      }}
    >
      {(Map) => props.children(Map)}
    </LazyPart>
  );
}
