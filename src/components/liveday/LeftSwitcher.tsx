import { For, Show } from "solid-js";
import type { LeftoverCity } from "@/lib/liveday/leftovers";
import type { OverviewWaiting } from "./types";

export interface LeftSwitcherProps {
  cityName: string;
  /** The cities with something left: offered only when there are two or more. */
  cities: readonly LeftoverCity[];
  cityKey: string;
  onPick: (cityKey: string) => void;
  /** The host's other view of the trip. Shares this row so it costs no height. */
  onOverview?: () => void;
  /** What is waiting in Overview: counted on its button. */
  waiting?: OverviewWaiting;
}

const counted = (n: number, one: string) => (n > 0 ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);

/** `DaySwitcher`'s row for the leftovers walk: the title, a button per city, then Overview. */
export default function LeftSwitcher(props: LeftSwitcherProps) {
  const waiting = () => (props.waiting?.suggestions ?? 0) + (props.waiting?.comments ?? 0);
  /** "Overview, 2 suggestions and 1 new comment": the number alone says too little aloud. */
  const overviewLabel = () =>
    waiting() > 0
      ? `Overview, ${[
          ...counted(props.waiting?.suggestions ?? 0, "suggestion"),
          ...counted(props.waiting?.comments ?? 0, "new comment"),
        ].join(" and ")}`
      : undefined;

  return (
    <div class="ld-tabs">
      <div class="ld-tabs__days">
        <h2 class="ld-tabs__title">
          Left to see
          <Show when={props.cityName}> · {props.cityName}</Show>
        </h2>
        <Show when={props.cities.length >= 2}>
          <For each={props.cities}>
            {(city) => (
              <button
                type="button"
                class="ld-tab ld-focus"
                data-left-city={city.key}
                aria-pressed={city.key === props.cityKey ? "true" : "false"}
                onClick={() => props.onPick(city.key)}
              >
                {city.name}{" "}
                <span class="font-coord text-[0.6875rem] font-normal">{city.count}</span>
              </button>
            )}
          </For>
        </Show>
      </div>
      <Show when={props.onOverview}>
        <button
          type="button"
          class="ld-tab ld-tab--view ld-focus"
          data-testid="ld-overview"
          aria-label={overviewLabel()}
          onClick={() => props.onOverview?.()}
        >
          Overview
          <Show when={waiting() > 0}>
            <span class="ld-tab__count font-coord" title={overviewLabel()}>
              {waiting() > 9 ? "9+" : waiting()}
            </span>
          </Show>
        </button>
      </Show>
    </div>
  );
}
