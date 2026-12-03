import { For, Show } from "solid-js";
import { Bike, Car, ExternalLink, Footprints, TramFront } from "~/ui/icons";
import type { RouteTotal } from "@/lib/liveday/leg-cache";
import { TRAVEL_MODES, type TravelMode } from "@/lib/liveday/types";
import { aria, formatTime, formatTimeShort, MODE_LABEL } from "./format";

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
    return t ? formatTimeShort(t.seconds, t.estimate) : "…";
  };
  /** The whole of it, for a screen reader and a hover. */
  const said = (m: TravelMode) => {
    const t = props.totals[m];
    return props.hasRoute && t
      ? `${MODE_LABEL[m]}, ${formatTime(t.seconds, t.estimate)}`
      : MODE_LABEL[m];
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
              title={said(m)}
              aria-label={said(m)}
              data-mode={m}
              aria-checked={aria(props.mode === m)}
              tabindex={props.mode === m ? 0 : -1}
              onClick={() => props.onPick(m)}
            >
              <Icon class="h-4 w-4 flex-none" aria-hidden="true" />
              <span class="font-coord truncate">{total(m)}</span>
            </button>
          );
        }}
      </For>
      <Show
        when={props.transitUrl}
        fallback={
          <span class="ld-mode opacity-50" aria-hidden="true">
            <TramFront class="h-4 w-4 flex-none" />
            <span class="font-coord">–</span>
          </span>
        }
      >
        <a
          class="ld-mode ld-focus"
          title="Transit"
          href={props.transitUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Transit: opens the next stop in Google Maps"
          onClick={() => props.onTransit()}
        >
          <TramFront class="h-4 w-4 flex-none" aria-hidden="true" />
          <span class="inline-flex items-center gap-1">
            Maps
            <ExternalLink class="h-3 w-3" aria-hidden="true" />
          </span>
        </a>
      </Show>
    </div>
  );
}
