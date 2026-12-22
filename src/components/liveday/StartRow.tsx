import { createSignal, For, Show } from "solid-js";
import { BedDouble, ChevronDown, Crosshair, LocateFixed, MapPin, Search } from "~/ui/icons";
import type { ResolvedStart, StartChoice } from "@/lib/liveday/origin";
import type { LiveDay } from "@/lib/liveday/types";
import { aria, fallbackMessage } from "./format";
import type { FoundPlace } from "./types";

export interface StartRowProps {
  day: LiveDay;
  /** The start in use, which may not be the one picked. */
  start?: ResolvedStart;
  choice?: StartChoice;
  /** The pin letter of a stop of the day. */
  labelOf: (stopId: string) => string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (choice: StartChoice | undefined) => void;
  /** "My location" was tapped: the one place the browser may be asked for permission. */
  onMyLocation: () => void;
  /** The traveller wants to tap the map for a start. */
  onPickOnMap: () => void;
  searchPlaces?: (query: string, city: string | undefined) => Promise<FoundPlace[]>;
  /** The rows below have no drag handle (read only): line up with them. */
  plain?: boolean;
}

/** What the start is called, on the row and in the fallback sentence. */
export function startName(start: ResolvedStart, labelOf: StartRowProps["labelOf"]): string {
  switch (start.kind) {
    case "my_location":
      return "My location";
    case "hotel":
      return start.name ?? "Your hotel";
    case "stop": {
      const label = start.stopId ? labelOf(start.stopId) : undefined;
      return `${label ? `${label} · ` : ""}${start.name ?? "a stop"}`;
    }
    case "place":
      return start.name ?? "A place";
    default:
      return "A point on the map";
  }
}

/** The dot that says which start is the picked one. */
const mark = (on: boolean) => (
  <span
    class="ml-auto h-2 w-2 flex-none rounded-full"
    style={{ background: on ? "hsl(var(--foreground))" : "transparent" }}
    aria-hidden="true"
  />
);

const optionClass =
  "ld-focus flex min-h-[44px] w-full items-center gap-3 rounded-lg px-2 text-left text-sm hover:bg-muted";

/**
 * The first row of the day's timeline: a dot, where the route starts and a
 * chevron, and the picker under it: my location, the hotel, a
 * stop of the day, a searched place, or a point tapped on the map. When the
 * start in use is not the one picked, the row says why.
 */
export default function StartRow(props: StartRowProps) {
  const [query, setQuery] = createSignal("");
  const [found, setFound] = createSignal<FoundPlace[] | undefined>();
  const [searching, setSearching] = createSignal(false);
  const [searchFailed, setSearchFailed] = createSignal(false);

  const name = () => (props.start ? startName(props.start, props.labelOf) : "Nowhere yet");
  /**
   * What the row says. A route that begins at the first stop only because
   * there was nowhere else to begin would name the very stop under it.
   */
  const shown = () =>
    props.start?.kind === "stop" && !props.start.chosen ? "At the first stop" : name();
  const isChosen = (kind: StartChoice["kind"], stopId?: string) =>
    props.choice?.kind === kind &&
    (kind !== "stop" || (props.choice.kind === "stop" && props.choice.stopId === stopId));

  const pick = (choice: StartChoice | undefined) => {
    props.onPick(choice);
    props.onOpenChange(false);
  };

  const search = async (e: Event) => {
    e.preventDefault();
    const q = query().trim();
    if (!q || !props.searchPlaces || searching()) return;
    setSearching(true);
    setSearchFailed(false);
    try {
      setFound((await props.searchPlaces(q, props.day.city)).slice(0, 5));
    } catch {
      setFound(undefined);
      setSearchFailed(true);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div class="ld-start-wrap">
      <div class="ld-start" data-plain={props.plain ? "" : undefined}>
        <span />
        <span class="ld-start__dot" aria-hidden="true" />
        <button
          type="button"
          class="ld-start__name ld-focus"
          aria-expanded={aria(props.open)}
          aria-controls="ld-start-picker"
          onClick={() => props.onOpenChange(!props.open)}
        >
          <span class="sr-only">Where the route starts: </span>
          <span class="min-w-0 truncate">{shown()}</span>
          <ChevronDown
            class="h-4 w-4 flex-none text-muted-foreground"
            style={{ transform: props.open ? "rotate(180deg)" : undefined }}
            aria-hidden="true"
          />
        </button>
      </div>

      <Show when={props.start?.fallback}>
        {(why) => (
          <div class="ld-note mx-3 mb-1" data-tone="warn" role="status">
            <span class="min-w-0 flex-1">
              {fallbackMessage(why(), name())}
              <Show when={why() === "denied"}>
                {" "}
                Allow location for this site in your browser to start from where you are.
              </Show>
            </span>
            <Show when={why() === "unavailable"}>
              <button
                type="button"
                class="ld-focus -my-1 min-h-[44px] flex-none rounded-lg px-2 text-sm font-semibold underline underline-offset-2"
                onClick={() => props.onMyLocation()}
              >
                Turn on
              </button>
            </Show>
          </div>
        )}
      </Show>

      <Show when={props.open}>
        <div
          id="ld-start-picker"
          class="mx-3 mb-2 rounded-xl border border-border bg-card p-1.5"
          role="group"
          aria-label="Where the route starts"
        >
          <button
            type="button"
            class={optionClass}
            aria-pressed={aria(isChosen("my_location"))}
            onClick={() => {
              props.onMyLocation();
              props.onOpenChange(false);
            }}
          >
            <LocateFixed class="h-4 w-4 flex-none text-muted-foreground" aria-hidden="true" />
            My location
            {mark(isChosen("my_location"))}
          </button>

          <Show when={props.day.hotel}>
            {(hotel) => (
              <button
                type="button"
                class={optionClass}
                aria-pressed={aria(isChosen("hotel"))}
                onClick={() => pick({ kind: "hotel" })}
              >
                <BedDouble class="h-4 w-4 flex-none text-muted-foreground" aria-hidden="true" />
                <span class="min-w-0 truncate">{hotel().name}</span>
                {mark(isChosen("hotel"))}
              </button>
            )}
          </Show>

          <For each={props.day.stops.filter((s) => s.position)}>
            {(stop) => (
              <button
                type="button"
                class={optionClass}
                aria-pressed={aria(isChosen("stop", stop.id))}
                onClick={() => pick({ kind: "stop", stopId: stop.id })}
              >
                <span
                  class="font-coord w-4 flex-none text-center text-xs text-muted-foreground"
                  aria-hidden="true"
                >
                  {props.labelOf(stop.id)}
                </span>
                <span class="min-w-0 truncate">{stop.name}</span>
                {mark(isChosen("stop", stop.id))}
              </button>
            )}
          </For>

          <button type="button" class={optionClass} onClick={() => props.onPickOnMap()}>
            <Crosshair class="h-4 w-4 flex-none text-muted-foreground" aria-hidden="true" />
            Pick a point on the map
            {mark(isChosen("map_point"))}
          </button>

          <Show when={props.searchPlaces}>
            <form class="mt-1 flex gap-2 border-t border-border px-1 pt-2" onSubmit={search}>
              <label class="relative min-w-0 flex-1">
                <span class="sr-only">Search for a place to start from</span>
                <Search
                  class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  class="h-11 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  placeholder="Another place"
                  value={query()}
                  onInput={(e) => setQuery(e.currentTarget.value)}
                />
              </label>
              <button
                type="submit"
                class="ld-chip-btn ld-focus"
                disabled={searching() || !query().trim()}
              >
                {searching() ? "Searching…" : "Search"}
              </button>
            </form>
            <Show when={searchFailed()}>
              <p class="px-2 pt-2 text-xs text-destructive" role="alert">
                We couldn't search places. Try again.
              </p>
            </Show>
            <Show when={found()}>
              {(places) => (
                <Show
                  when={places().length > 0}
                  fallback={<p class="px-2 py-2 text-xs text-muted-foreground">No place found.</p>}
                >
                  <For each={places()}>
                    {(place) => (
                      <button
                        type="button"
                        class={optionClass}
                        onClick={() =>
                          pick({ kind: "place", name: place.name, position: place.position })
                        }
                      >
                        <MapPin
                          class="h-4 w-4 flex-none text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span class="min-w-0">
                          <span class="block truncate">{place.name}</span>
                          <Show when={place.detail}>
                            <span class="block truncate text-xs text-muted-foreground">
                              {place.detail}
                            </span>
                          </Show>
                        </span>
                      </button>
                    )}
                  </For>
                </Show>
              )}
            </Show>
          </Show>

          <Show when={props.choice}>
            <button
              type="button"
              class={`${optionClass} mt-1 border-t border-border text-muted-foreground`}
              onClick={() => pick(undefined)}
            >
              Let Lugarly choose the start
            </button>
          </Show>
        </div>
      </Show>
    </div>
  );
}
