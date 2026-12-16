// The days ahead at the place: one row per day, each a low-to-high bar on a
// scale shared by the whole week, so a warm day reads as warm against the
// others. Today's bar carries a dot at the temperature now. One day is marked
// as the one to plan, and its action seeds the question box.
import { createMemo, For, Show } from "solid-js";
import { ArrowRight } from "~/ui/icons";
import type { PlaceBriefData } from "~/lib/api/placeBrief";
import {
  barGeometry,
  bestDayIndex,
  daysFromToday,
  localDateKey,
  placeDayLabel,
  placeDayName,
  rainTick,
  tempPosition,
  tempScale,
} from "~/lib/dashboard/place-hero";
import { requestHeroPrompt } from "~/lib/dashboard/hero-prompt";

export default function ForecastRow(props: { brief: PlaceBriefData; now: Date }) {
  const tz = () => props.brief.city.timeZone;
  const days = createMemo(() => daysFromToday(props.brief.daily, props.now, tz()));
  const todayKey = createMemo(() => localDateKey(props.now, tz()));
  const scale = createMemo(() => tempScale(days(), props.brief.current?.tempC));
  const best = createMemo(() => bestDayIndex(days(), props.now, tz()));

  const isToday = (iso: string) => localDateKey(new Date(iso), tz()) === todayKey();

  const plan = (iso: string) => {
    requestHeroPrompt(`A day in ${props.brief.city.name} on ${placeDayName(iso, tz())}`);
  };

  return (
    <Show when={days().length > 1 && scale()}>
      {(s) => (
        <section
          class="loci-card mb-6 p-5 sm:p-6"
          aria-label={`Weather in ${props.brief.city.name}`}
        >
          <p class="kicker mb-3">
            The days ahead
            <Show when={props.brief.estimated}>
              <span class="ml-2 normal-case tracking-normal text-muted-foreground">estimated</span>
            </Show>
          </p>
          <ol class="space-y-1">
            <For each={days()}>
              {(d, i) => {
                const g = () => barGeometry(d, s());
                const rain = () => rainTick(d.precipProb);
                const marked = () => best() === i();
                return (
                  <li
                    class={[
                      "grid grid-cols-[3rem_2.25rem_minmax(0,1fr)_2.25rem_2.75rem] items-center gap-2 rounded-lg px-2 py-1.5 sm:grid-cols-[3.5rem_2.5rem_minmax(0,1fr)_2.5rem_3rem_9.5rem]",
                      { "bg-secondary/40": marked() },
                    ]}
                  >
                    <span class="text-sm text-foreground">
                      {isToday(d.date) ? "Today" : placeDayLabel(d.date, tz())}
                    </span>
                    <span class="text-right text-sm tabular-nums text-muted-foreground">
                      {Math.round(d.lowC)}°
                    </span>
                    <span
                      class="forecast-track"
                      role="img"
                      aria-label={`${d.condition || "Weather"}, ${Math.round(d.lowC)} to ${Math.round(d.highC)} degrees`}
                    >
                      <span
                        class="forecast-bar"
                        style={{ left: `${g().left}%`, width: `${g().width}%` }}
                      />
                      <Show when={isToday(d.date) && props.brief.current}>
                        {(c) => (
                          <span
                            class="forecast-now"
                            style={{ left: `${tempPosition(c().tempC, s())}%` }}
                          />
                        )}
                      </Show>
                    </span>
                    <span class="text-sm tabular-nums text-foreground">{Math.round(d.highC)}°</span>
                    <span
                      class="flex h-4 items-end gap-1"
                      title={rain() ? `${rain()}% chance of rain` : undefined}
                    >
                      <Show when={rain()}>
                        {(r) => (
                          <>
                            <span
                              class="forecast-rain"
                              style={{ height: `${Math.max(4, (r() / 100) * 16)}px` }}
                              aria-hidden="true"
                            />
                            <span class="font-coord text-[10px] leading-none tabular-nums text-holo">
                              {r()}%<span class="sr-only"> chance of rain</span>
                            </span>
                          </>
                        )}
                      </Show>
                    </span>
                    <Show when={marked()}>
                      <button
                        type="button"
                        onClick={() => plan(d.date)}
                        class="col-span-full inline-flex min-h-11 items-center gap-1 justify-self-start text-sm font-medium text-primary hover:underline active:scale-[0.98] sm:col-span-1 sm:min-h-0 sm:justify-self-end"
                      >
                        Plan {placeDayName(d.date, tz())}
                        <ArrowRight class="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ol>
        </section>
      )}
    </Show>
  );
}
