// On a trip day the desk leads with the day itself: which day, the next stop,
// and the way back into the plan. The prompt box moves below it.
import { For, Show } from "solid-js";
import LazyPart from "~/components/LazyPart";
import { useFixMyDay } from "~/lib/api/entitlements";
import { isChunkLoadFailure } from "~/lib/lazyChunk";
import { dayAccessOf } from "~/lib/trips/live-day-host";
import { ArrowRight, MapPin } from "~/ui/icons";
import type { TripToday } from "~/lib/dashboard/today";
import { plural } from "~/lib/dashboard/format";
import { minutesToHHMM } from "~/lib/trip-format";

interface Props {
  today: TripToday;
}

// The chips are their own download (TodayFix): fetched only for the trip's
// owner while the switch is on, so the desk's first load carries none of them.
const loadTodayFix = () => import("./TodayFix");

/** A chips download that failed leaves the band as it was; any other error goes on. */
const noChips = (error: unknown) => {
  if (!isChunkLoadFailure(error)) throw error;
  return null;
};

export default function TodayBand(props: Props) {
  const city = () =>
    props.today.day.cityName || props.today.trip.cityName || props.today.trip.title;
  const fixOn = useFixMyDay();
  // A cheap first gate, so a viewer, a co-planner or a travel day never fetch
  // the chips; TodayFix checks again with the full rule.
  const mayFix = () =>
    fixOn() && !props.today.day.travelDay && dayAccessOf(props.today.trip, true) === "owner";
  const stops = () => [...props.today.day.stops].sort((a, b) => a.orderIndex - b.orderIndex);

  return (
    <section class="loci-card mb-6 p-5 sm:p-6" aria-label="Today on your trip">
      <p class="kicker mb-2">
        today · day {props.today.day.dayNumber} of {props.today.trip.days.length}
      </p>
      <h2 class="text-2xl text-foreground sm:text-3xl">{city()}</h2>

      <Show
        when={props.today.next}
        fallback={
          <Show when={props.today.day.stops.length === 0}>
            <p class="mt-3 text-sm text-muted-foreground">Nothing planned today yet.</p>
          </Show>
        }
      >
        {(next) => (
          <div class="mt-4 flex items-start gap-3">
            <MapPin class="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <div class="min-w-0">
              <p class="text-sm text-muted-foreground">Next</p>
              <p class="text-base font-medium text-foreground">
                {next().name}
                <Show when={next().startMinute !== undefined}>
                  <span class="font-coord text-sm text-muted-foreground">
                    {" "}
                    · {minutesToHHMM(next().startMinute)}
                  </span>
                </Show>
              </p>
            </div>
          </div>
        )}
      </Show>

      <Show when={mayFix()}>
        <LazyPart load={loadTodayFix} loading={null} failed={noChips}>
          {(TodayFix) => <TodayFix today={props.today} />}
        </LazyPart>
      </Show>

      <Show when={stops().length > 1}>
        <ol class="mt-4 flex flex-wrap gap-x-3 gap-y-1 font-coord text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
          <For each={stops()}>
            {(s) => <li class={{ "text-foreground": s.id === props.today.next?.id }}>{s.name}</li>}
          </For>
        </ol>
      </Show>

      <a
        href={`/trips/${props.today.trip.id}`}
        class="mt-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline active:scale-[0.98]"
      >
        Open today's plan · {plural(stops().length, "stop")}
        <ArrowRight class="h-4 w-4" aria-hidden="true" />
      </a>
    </section>
  );
}
