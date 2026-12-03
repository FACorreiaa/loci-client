import { For, Show } from "solid-js";
import { Bike, Car, ExternalLink, Footprints, TramFront } from "~/ui/icons";
import type { RouteTotal } from "@/lib/liveday/leg-cache";
import { TRAVEL_MODES, type TravelMode } from "@/lib/liveday/types";
import { aria, formatTime, MODE_LABEL } from "./format";

export interface ModeTabsProps {
  mode: TravelMode;
  totals: Partial<Record<TravelMode, RouteTotal>>;
  /** False when there is no route to total (no stops left, or nowhere to start). */
  hasRoute: boolean;
  /** Google Maps directions by public transport; the web has no transit times of its own. */
  transitUrl?: string;
  onPick: (mode: TravelMode) => void;
  onTransit: () => void;
}

const ICON = { walk: Footprints, bike: Bike, car: Car } as const;

/** Walk, bike and car with the day's total in each; transit hands off to Google Maps. */
export default function ModeTabs(props: ModeTabsProps) {
  const total = (m: TravelMode) => {
    if (!props.hasRoute) return "–";
    const t = props.totals[m];
    return t ? formatTime(t.seconds, t.estimate) : "…";
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const i = TRAVEL_MODES.indexOf(props.mode);
    const next = TRAVEL_MODES[i + (e.key === "ArrowRight" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    props.onPick(next);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-mode="${next}"]`)?.focus();
  };

  return (
    <div
      class="ld-modes"
      role="radiogroup"
      aria-label="How you're getting around"
      onKeyDown={onKey}
    >
      <For each={TRAVEL_MODES}>
        {(m) => {
          const Icon = ICON[m];
          return (
            <button
              type="button"
              role="radio"
              class="ld-mode ld-focus"
              data-mode={m}
              aria-checked={aria(props.mode === m)}
              tabindex={props.mode === m ? 0 : -1}
              onClick={() => props.onPick(m)}
            >
              <span class="ld-mode__label">
                <Icon class="h-4 w-4" aria-hidden="true" />
                {MODE_LABEL[m]}
              </span>
              <span class="font-coord text-[0.6875rem]">{total(m)}</span>
            </button>
          );
        }}
      </For>
      <Show
        when={props.transitUrl}
        fallback={
          <span class="ld-mode opacity-50" aria-hidden="true">
            <span class="ld-mode__label">
              <TramFront class="h-4 w-4" />
              Transit
            </span>
            <span class="font-coord text-[0.6875rem]">–</span>
          </span>
        }
      >
        <a
          class="ld-mode ld-focus"
          href={props.transitUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Transit: opens the next stop in Google Maps"
          onClick={() => props.onTransit()}
        >
          <span class="ld-mode__label">
            <TramFront class="h-4 w-4" aria-hidden="true" />
            Transit
          </span>
          <span class="inline-flex items-center gap-1 text-[0.6875rem]">
            Maps
            <ExternalLink class="h-3 w-3" aria-hidden="true" />
          </span>
        </a>
      </Show>
    </div>
  );
}
