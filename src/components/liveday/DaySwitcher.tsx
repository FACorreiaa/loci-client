import { For, Show } from "solid-js";
import type { TripDay } from "@/lib/api/trips";
import type { OverviewWaiting } from "./types";

export interface DaySwitcherProps {
  days: TripDay[];
  dayId: string;
  onPick: (dayId: string) => void;
  /** The host's other view of the trip. Shares this row so it costs no height. */
  onOverview?: () => void;
  /** What is waiting in Overview: counted on its button. */
  waiting?: OverviewWaiting;
}

const counted = (n: number, one: string) => (n > 0 ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);

/** "Mon" and "7". A phone shows only the number: three days and Overview share its width. */
const shortDate = (iso?: string) => {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return {
    weekday: d.toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" }),
    day: d.toLocaleDateString(undefined, { day: "numeric", timeZone: "UTC" }),
  };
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
              <Show when={shortDate(day.date)}>
                {(date) => (
                  <span class="font-coord ml-1.5 text-[0.6875rem] font-normal opacity-80">
                    <span class="ld-tab__weekday">{date().weekday} </span>
                    {date().day}
                  </span>
                )}
              </Show>
            </button>
          )}
        </For>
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
