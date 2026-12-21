// The trip that belongs at the top of the desk: when, where, how long, and a way in.
import { createMemo, Show } from "solid-js";
import { ArrowRight } from "~/ui/icons";
import {
  daysUntil,
  tripCoords,
  tripDateRange,
  stopsLeft,
  tripStopCount,
  untilLabel,
  type NextTrip,
} from "~/lib/dashboard/next-trip";
import { plural } from "~/lib/dashboard/format";
import { pickUpHref } from "~/lib/trips/pick-up-href";
import NextTripWeather from "./NextTripWeather";

interface Props {
  next: NextTrip;
}

export default function NextTripBand(props: Props) {
  const trip = () => props.next.trip;

  const kicker = () => {
    if (props.next.kind === "pick-up" || props.next.kind === "latest-kept")
      return "continue your latest trip";
    if (props.next.kind === "latest-updated") return "latest route";
    const label = untilLabel(daysUntil(trip(), new Date()));
    return label ? `next trip · ${label}` : "next trip";
  };

  const heading = () => trip().cityName || trip().title;
  const showTitle = () => Boolean(trip().title) && trip().title !== heading();

  const meta = () =>
    [
      tripDateRange(trip()),
      plural(trip().days.length, "day"),
      props.next.kind === "pick-up"
        ? `${stopsLeft(trip())} left`
        : plural(tripStopCount(trip()), "stop"),
    ]
      .filter(Boolean)
      .join(" · ");

  const pickUp = () => props.next.kind === "pick-up";
  const href = () => (pickUp() ? pickUpHref(trip().id) : `/trips/${trip().id}`);
  const label = () => (pickUp() ? "Pick up where you left off" : "Open");

  const coords = createMemo(() => tripCoords(trip()));

  return (
    <section class="loci-card mb-6 p-5 sm:p-6" aria-label="Next trip">
      <div class="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
        <div class="min-w-0">
          <p class="kicker mb-2">{kicker()}</p>
          <h2 class="text-2xl text-foreground sm:text-3xl">{heading()}</h2>
          <Show when={showTitle()}>
            <p class="mt-1 text-sm text-muted-foreground">{trip().title}</p>
          </Show>
          <p class="mt-3 font-coord text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
            {meta()}
          </p>
          <a
            href={href()}
            class="mt-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline active:scale-[0.98]"
          >
            {label()}
            <ArrowRight class="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
        <NextTripWeather lat={coords()?.lat} lon={coords()?.lon} />
      </div>
    </section>
  );
}
