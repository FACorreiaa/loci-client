import { For, Show } from "solid-js";
import type { TripDay } from "@/lib/api/trips";

export interface DaySwitcherProps {
  days: TripDay[];
  dayId: string;
  onPick: (dayId: string) => void;
  /** The host's other view of the trip. Shares this row so it costs no height. */
  onOverview?: () => void;
}

const shortDate = (iso?: string) => {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? undefined
    : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", timeZone: "UTC" });
};

/**
 * The trip's days as tabs. While a stop is being dragged the other days are
 * drop targets: the drag code finds them by `data-day-id`.
 */
export default function DaySwitcher(props: DaySwitcherProps) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const i = props.days.findIndex((d) => d.id === props.dayId);
    const next = props.days[i + (e.key === "ArrowRight" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    props.onPick(next.id);
    const tabs = (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[role=tab]");
    tabs[props.days.indexOf(next)]?.focus();
  };

  return (
    <div class="ld-tabs">
      <div class="ld-tabs__days" role="tablist" aria-label="Days of the trip" onKeyDown={onKey}>
        <For each={props.days}>
          {(day) => (
            <button
              type="button"
              role="tab"
              class="ld-tab ld-focus"
              data-day-id={day.id}
              aria-selected={day.id === props.dayId ? "true" : "false"}
              tabindex={day.id === props.dayId ? 0 : -1}
              onClick={() => props.onPick(day.id)}
            >
              Day {day.dayNumber}
              {shortDate(day.date) ? (
                <span class="font-coord ml-1.5 text-[0.6875rem] font-normal opacity-80">
                  {shortDate(day.date)}
                </span>
              ) : null}
            </button>
          )}
        </For>
      </div>
      <Show when={props.onOverview}>
        <button
          type="button"
          class="ld-tab ld-tab--view ld-focus"
          data-testid="ld-overview"
          onClick={() => props.onOverview?.()}
        >
          Overview
        </button>
      </Show>
    </div>
  );
}
