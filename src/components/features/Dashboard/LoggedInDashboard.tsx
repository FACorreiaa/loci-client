// The traveller's desk: the place hero, the question box, the next trip,
// shortcuts, what is kept, and where they have been. Every number here is a
// real row; sections that would be empty are absent rather than zero.
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { useFavoritesList } from "~/lib/api/favorites";
import { useTrips } from "~/lib/api/trips";
import { useTripTracking } from "~/lib/api/trip-capability";
import { pickNextTrip } from "~/lib/dashboard/next-trip";
import { pickToday } from "~/lib/dashboard/today";
import { pickPlaceSource, type PlaceSource } from "~/lib/dashboard/place-source";
import { usePlaceBrief, usePlaceHighlights } from "~/lib/api/placeBrief";
import { useUserProfileQuery } from "~/lib/api/user";
import { useUserLocation } from "~/contexts/LocationContext";
import { PlaceHero, PlaceLocateBand } from "./PlaceHero";
import ForecastRow from "./ForecastRow";
import PlaceHighlights from "./PlaceHighlights";
import LocalFoods from "./LocalFoods";
import DeskHero from "./DeskHero";
import NextTripBand from "./NextTripBand";
import TodayBand from "./TodayBand";
import HereNowBand from "./HereNowBand";
import InSeasonBand from "./InSeasonBand";
import NewsTickerBand from "./NewsTickerBand";
import KeptSection from "./KeptSection";
import WhereYouveBeen from "./WhereYouveBeen";

const shortcuts = [
  { id: "nearby", label: "Nearby", href: "/discover?category=nearby" },
  { id: "dining", label: "Dining", href: "/discover?category=dining" },
  { id: "weekend", label: "Weekend", href: "/discover?category=weekend" },
  { id: "compare", label: "Compare", href: "/compare" },
  { id: "gastronomy", label: "Local food", href: "/gastronomy" },
] as const;

export default function LoggedInDashboard() {
  const tripsQuery = useTrips();
  const favoritesQuery = useFavoritesList();

  const tracking = useTripTracking();
  const next = createMemo(() => pickNextTrip(tripsQuery.data ?? [], new Date(), tracking()));
  // On a trip day, today leads and the prompt box follows.
  const today = createMemo(() => pickToday(tripsQuery.data ?? [], new Date()));
  const settled = () => !tripsQuery.isLoading && !favoritesQuery.isLoading;

  // The place hero. A position already granted answers at once; the other
  // tiers wait for trips and the profile, so the hero does not describe the
  // profile city and then jump to the trip's.
  const location = useUserLocation();
  const profileQuery = useUserProfileQuery();
  const sourceReady = () =>
    location.userLocation() != null || (!tripsQuery.isLoading && !profileQuery.isPending);
  const source = createMemo<PlaceSource>(() =>
    sourceReady()
      ? pickPlaceSource({
          device: location.userLocation(),
          today: today(),
          next: next(),
          profile: profileQuery.data,
        })
      : { kind: "none" },
  );
  const brief = usePlaceBrief(source);
  const highlights = usePlaceHighlights(() => brief.data?.city.id);
  const hero = () => brief.data;
  // Bearings to highlights are worked out here from the traveller's own fix,
  // and only when the hero is about where they stand.
  const deviceFrom = () =>
    source().kind === "device" ? (location.userLocation() ?? undefined) : undefined;

  // The hero's local time moves with the clock.
  const [now, setNow] = createSignal(new Date());
  onSettled(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  });

  const locate = () => {
    location.requestLocation().catch(() => {
      // LocationContext keeps the message; the band shows it.
    });
  };

  return (
    <div class="min-h-[100dvh] bg-background text-foreground">
      <Show when={hero()}>{(b) => <PlaceHero brief={b()} now={now()} />}</Show>
      <div
        class={["mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6", hero() ? "pt-0" : "pt-8 sm:pt-12"]}
      >
        <Show when={sourceReady() && source().kind === "none" && !brief.isFetching}>
          <PlaceLocateBand
            onLocate={locate}
            busy={location.isLoadingLocation()}
            error={location.error() ?? undefined}
          />
        </Show>

        <Show
          when={today()}
          fallback={
            <>
              <DeskHero heading={hero() ? "h2" : "h1"} />
              <HereNowBand weather={!(hero() && source().kind === "device")} />
            </>
          }
        >
          {(t) => (
            <>
              <TodayBand today={t()} />
              <HereNowBand weather={!(hero() && source().kind === "device")} />
              <DeskHero heading={hero() ? "h2" : "h1"} />
            </>
          )}
        </Show>

        <Show when={hero()}>
          {(b) => (
            <>
              <ForecastRow brief={b()} now={now()} />
              <Show when={highlights.data}>
                {(h) => (
                  <PlaceHighlights city={b().city.name} highlights={h()} from={deviceFrom()} />
                )}
              </Show>
              <LocalFoods city={b().city.name} />
            </>
          )}
        </Show>

        <InSeasonBand />

        <NewsTickerBand />

        <Show when={!today() && next()}>{(n) => <NextTripBand next={n()} />}</Show>

        <nav class="mb-10 flex flex-wrap gap-2" aria-label="Shortcuts">
          {/* "Local food" says what the hero's food list already says. */}
          <For each={hero() ? shortcuts.filter((s) => s.id !== "gastronomy") : shortcuts}>
            {(item) => (
              <a
                href={item.href}
                class="loci-chip--surface rounded-full px-3 py-1.5 text-sm active:scale-[0.98]"
              >
                {item.label}
              </a>
            )}
          </For>
        </nav>

        <KeptSection
          favorites={favoritesQuery.data?.favorites}
          trips={tripsQuery.data ?? []}
          excludeTripId={next()?.trip.id}
          settled={settled()}
        />

        <WhereYouveBeen />
      </div>
    </div>
  );
}
