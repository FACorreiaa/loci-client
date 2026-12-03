import { createMemo, createSignal, Errored, Loading, type Component } from "solid-js";
import type { JSX } from "@solidjs/web";
import { MapUnavailable } from "~/components/features/Map/MapErrorBoundary";
import { lazyChunk } from "~/lib/lazyChunk";
import { logger } from "~/lib/logger";

/**
 * The map's place on the day screen, whether or not the map's code arrives.
 *
 * The map is its own download. When that download fails (no connection, or a
 * deploy took the file away) the failure stays in this box: the list beside
 * it goes on working, and "Try again" asks for the code once more. Each try
 * is a new `lazy`, because one that has failed stays failed.
 */
// The constraint mirrors solid-js `lazy`: narrowing it would reject the map.
// oxlint-disable-next-line @typescript-eslint/no-explicit-any
export default function MapFrame<T extends Component<any>>(props: {
  load: () => Promise<{ default: T }>;
  children: (Map: T) => JSX.Element;
}): JSX.Element {
  const [attempt, setAttempt] = createSignal(0);
  const Map = createMemo(() => {
    attempt();
    return lazyChunk(props.load);
  });
  return (
    <Errored
      fallback={(error) => {
        logger.warn("[liveday] the map did not load", error());
        return (
          <MapUnavailable
            reason="init_failed"
            class="rounded-none"
            // A new attempt is a new `lazy` in the place that failed, and the
            // boundary clears by itself when that place is drawn again.
            onRetry={() => setAttempt((n) => n + 1)}
          />
        );
      }}
    >
      <Loading fallback={<div class="ld-skeleton h-full w-full" />}>
        {props.children(Map())}
      </Loading>
    </Errored>
  );
}
