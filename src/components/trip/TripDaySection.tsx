import { createSignal, Show } from "solid-js";
import { Trash2 } from "~/ui/icons";
import { Button } from "~/ui/button";
import { Badge } from "~/ui/badge";
import { summariseDay } from "~/lib/trip-format";
import type { TripDay } from "~/lib/api/trips";
import type { DayStart } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import DayStartLine from "./DayStartLine";
import { DayVerdictLine } from "~/components/itinerary/LazyCheck";
import { tallyChecks } from "~/lib/stop-check";
import type { JSX } from "@solidjs/web";

export interface TripDaySectionProps {
  day: TripDay;
  /** The trip's primary city, so a day only names its city when it differs. */
  tripCityName: string;
  dotColor: string;
  /** The stop rows. */
  children: JSX.Element;
  /** The add-a-stop control, hidden outside edit mode. */
  addSlot?: JSX.Element;
  /** How the day begins from the stay in its city, when there is one. */
  dayStart?: DayStart;
  /**
   * Removes the day. Given only to the owner in edit mode on a single-city
   * trip; confirms first. Disabled when it is the only day left.
   */
  onRemoveDay?: () => void;
  removeDayDisabled?: boolean;
  /** Whether the remove confirmation is showing; held by the page, which outlives a refetch. */
  removeConfirming?: boolean;
  onRemoveConfirming?: (open: boolean) => void;
  /** The Fix my day chips, given on today's day only; drawn in the header after the summary. */
  fixSlot?: JSX.Element;
}

/**
 * One day of the trip. The header sticks under the nav while you scroll its
 * stops, so you always know which day you are looking at, and carries a
 * one-line summary — how many stops, the window they cover, how much of the
 * day they actually fill.
 */
export default function TripDaySection(props: TripDaySectionProps) {
  const summary = () => summariseDay(props.day);
  const showCity = () => props.day.cityName && props.day.cityName !== props.tripCityName;
  const walked = () => props.day.stops.filter((s) => s.mark === "done").length;
  const checks = () => tallyChecks(props.day.stops);
  const [localConfirming, setLocalConfirming] = createSignal(false);
  const confirming = () => props.removeConfirming ?? localConfirming();
  const setConfirming = (open: boolean) => {
    setLocalConfirming(open);
    props.onRemoveConfirming?.(open);
  };

  return (
    <section class="loci-card mb-6">
      {/* Sticky rather than overflow-clipped: an `overflow-hidden` ancestor
          would become the scrollport and silently defeat this. If the app
          shell ever clips, the header just renders in flow — no visual harm. */}
      <header class="sticky top-16 z-10 rounded-t-2xl border-b border-border bg-card px-4 py-3">
        <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 class="flex items-center gap-2 text-lg font-medium">
            <span
              class="h-2.5 w-2.5 rounded-full"
              style={{ "background-color": props.dotColor }}
              aria-hidden="true"
            />
            Day {props.day.dayNumber}
          </h2>
          <Show when={showCity()}>
            <span class="text-sm text-accent">{props.day.cityName}</span>
          </Show>
          <Show when={props.day.date}>
            <span class="text-sm text-muted-foreground">
              {new Date(props.day.date!).toLocaleDateString(undefined, {
                weekday: "short",
                day: "numeric",
                month: "short",
              })}
            </span>
          </Show>
          <Show when={props.day.travelDay}>
            <Badge variant="outline" class="font-coord text-[10px] uppercase tracking-[0.12em]">
              Travel day
            </Badge>
          </Show>
          <Show when={props.day.completedAt}>
            <Badge variant="secondary" class="font-coord text-[10px] uppercase tracking-[0.12em]">
              Day finished
            </Badge>
          </Show>
          <Show when={props.onRemoveDay}>
            <Button
              variant="ghost"
              size="sm"
              class="no-print ml-auto h-8 gap-1.5 text-muted-foreground hover:text-destructive"
              aria-label={`Remove day ${props.day.dayNumber}`}
              disabled={props.removeDayDisabled}
              onClick={() => setConfirming(true)}
            >
              <Trash2 class="h-4 w-4" aria-hidden="true" />
              Remove day
            </Button>
          </Show>
        </div>

        <Show when={confirming() && props.onRemoveDay}>
          <div class="no-print mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
            <span class="text-destructive">
              Remove day {props.day.dayNumber} and its {props.day.stops.length} stop
              {props.day.stops.length === 1 ? "" : "s"}?
            </span>
            <div class="ml-auto flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  setConfirming(false);
                  props.onRemoveDay?.();
                }}
              >
                Remove
              </Button>
            </div>
          </div>
        </Show>

        <p class="font-coord mt-1.5 text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {summary().stopCount} stop{summary().stopCount === 1 ? "" : "s"}
          <Show when={summary().window}>{(w) => <> · {w()}</>}</Show>
          <Show when={summary().totalLabel}>{(t) => <> · {t()} planned</>}</Show>
          <Show when={walked()}>{(n) => <> · {n()} walked</>}</Show>
          <Show when={checks().total > 0}>
            {" · "}
            <DayVerdictLine tally={checks()} />
          </Show>
        </p>
        {/* No wrapper: with the switch off the chips draw nothing at all. */}
        {props.fixSlot}
      </header>

      <div class="px-4 pb-4 pt-4">
        <Show when={props.dayStart}>
          {(start) => (
            <div class="mb-3">
              <DayStartLine start={start()} source="trip" />
            </div>
          )}
        </Show>
        <ol>{props.children}</ol>
        <Show when={props.addSlot}>
          <div class="no-print mt-3 pl-[2.75rem] sm:pl-[3.75rem]">{props.addSlot}</div>
        </Show>
      </div>
    </section>
  );
}
