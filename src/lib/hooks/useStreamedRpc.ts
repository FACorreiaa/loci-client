// src/lib/hooks/useStreamedRpc.ts
//
// The itinerary page's own search: the one it starts from `?message=…&cityName=…`,
// which is also where a toast's Retry lands.
//
// It used to open a private stream, abort it in onCleanup and never list it,
// so walking away from the page killed a search the server was still paying
// for — silently, with no toast. It now runs on the shared streamingService,
// the way a search from the dashboard does: the run outlives the page, is
// listed in the live store (so RunWatcher announces how it ended), survives a
// reload through its resume envelope, and reconnects after a dropped
// connection (reconnect.ts). This hook only mirrors that run into the store
// the page renders.
import { createStore, onFlush } from "solid-js";
import { createStreamingSession, streamingService } from "@/lib/streaming-service";
import { upsertRun } from "@/lib/streaming/live-stream-store";
import { responseHasContent } from "@/lib/streaming/response-content";
import { AiCityResponse } from "~/lib/api/types";
import type { RouteInfo } from "~/lib/streaming/chatStream";
import type { StopState } from "~/lib/streaming/multi-city";

/** One city of a multi-city search, as the stop builder hands it over. */
export type StopInput = { cityName: string; nights?: number };

type StreamedRpcOptions = {
  /**
   * The server named the run. The page puts the id in its URL here, so
   * RunWatcher knows the viewer is on the run's page and a reload restores it.
   */
  onStart?: (sessionId: string) => void;
  onData?: (_: AiCityResponse) => void;
  onComplete?: (meta?: { tripId?: string }) => void;
  onError?: (_: Error) => void;
};

/** The page this run is shown on, whatever url the server names later. */
export const itineraryHostPath = (sessionId: string): string =>
  `/itinerary?sessionId=${encodeURIComponent(sessionId)}`;

export function useStreamedRpc(
  message: () => string,
  cityName: () => string,
  profileId: () => string,
  opts: StreamedRpcOptions = {},
  // A multi-city search from the stop builder; two or more stops need no city.
  stops: () => StopInput[] | undefined = () => undefined,
  suggestOrder: () => boolean = () => false,
) {
  const [store, setStore] = createStore<{
    data: AiCityResponse | null;
    error: Error | null;
    isLoading: boolean;
    tripId: string | null;
    /** A multi-city run's route and cities; null / empty for one city. */
    route: RouteInfo | null;
    stops: StopState[];
  }>({
    data: null,
    error: null,
    isLoading: false,
    tripId: null,
    route: null,
    stops: [],
  });

  // This hook's run, by request id. A second connect() (the page's Try again)
  // supersedes it; unmounting the page does not.
  let current: string | null = null;

  const connect = async () => {
    const multi = (stops()?.length ?? 0) >= 2;
    if (!message() || (!cityName() && !multi)) {
      return;
    }
    if (current) streamingService.stop(current);

    setStore((d) => {
      d.isLoading = true;
      d.error = null;
      d.tripId = null;
      d.route = null;
      d.stops = [];
    });

    const requestId = `itinerary-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    current = requestId;
    const mine = () => current === requestId;

    const session = createStreamingSession("itinerary");
    session.query = message();
    session.city = cityName();

    const mirrorRoute = (s: { route?: RouteInfo; stops?: StopState[] }) => {
      if (!mine() || !s.route) return;
      const route = s.route;
      const cities = s.stops ?? [];
      setStore((d) => {
        d.route = route;
        d.stops = cities;
      });
    };

    const mirror = (data: unknown) => {
      if (!mine() || !responseHasContent(data as AiCityResponse)) return;
      // Merge into the current object, as Solid 1's setStore("data", obj) did
      // and as the itinerary page's own writer does: a frame that omits a
      // section must not drop it.
      setStore((d) => {
        const next = data as AiCityResponse;
        if (d.data && typeof d.data === "object" && next && typeof next === "object") {
          Object.assign(d.data, next);
        } else {
          d.data = next;
        }
      });
      opts.onData?.(data as AiCityResponse);
    };

    streamingService.startStream(
      {
        message: message(),
        cityName: cityName() || undefined,
        profileId: profileId() || undefined,
        requestId,
        stops: multi ? stops() : undefined,
        suggestOrder: multi ? suggestOrder() : undefined,
      },
      {
        session,
        onStart: (s) => {
          if (!mine() || !s.sessionId) return;
          const id = s.sessionId;
          upsertRun(id, { hostPath: itineraryHostPath(id) });
          // The page answers by writing the id into its URL. A navigation
          // holds every write made in the same frame until it settles, and
          // this frame carries the run's first store writes; the page is told
          // once those have landed, so they are not held with it.
          onFlush(() => {
            opts.onStart?.(id);
          });
        },
        onProgress: (s) => {
          mirrorRoute(s);
          mirror(s.data);
        },
        onComplete: (s) => {
          if (!mine()) return;
          current = null;
          mirrorRoute(s);
          mirror(s.data);
          const tripId = s.tripId;
          setStore((d) => {
            if (tripId) d.tripId = tripId;
            d.isLoading = false;
          });
          opts.onComplete?.(s.tripId ? { tripId: s.tripId } : undefined);
        },
        onError: (errorMessage) => {
          if (!mine()) return;
          current = null;
          const err = new Error(errorMessage);
          setStore((d) => {
            d.error = err;
            d.isLoading = false;
          });
          opts.onError?.(err);
          opts.onComplete?.(undefined);
        },
      },
    );
  };

  return { store, connect, setStore };
}
