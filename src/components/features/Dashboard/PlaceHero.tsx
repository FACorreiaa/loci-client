// The place hero: the city the dashboard is about, full bleed, over its own
// pre-blurred photo. Rendered only with a brief in hand; a failed or switched-off
// GetPlaceBrief leaves the dashboard exactly as it was.
import { createMemo, createSignal, Show } from "solid-js";
import { Dynamic } from "@solidjs/web";
import { MapPin } from "~/ui/icons";
import type { PlaceBriefData } from "~/lib/api/placeBrief";
import { conditionIcon } from "~/components/LocalWeather";
import { formatCoord } from "~/lib/dashboard/format";
import {
  fitsTitleFont,
  heroSaysEstimated,
  photoCredit,
  placeDateLabel,
  placeLocalTime,
} from "~/lib/dashboard/place-hero";
import "~/styles/place-hero.css";

export function PlaceHero(props: { brief: PlaceBriefData; now: Date }) {
  const [loaded, setLoaded] = createSignal(false);
  const city = () => props.brief.city;
  const photo = () => props.brief.photo;

  const subline = createMemo(() =>
    [
      [props.brief.region !== city().name ? props.brief.region : "", props.brief.countryName]
        .filter(Boolean)
        .join(", "),
      placeDateLabel(props.now, city().timeZone),
      placeLocalTime(props.now, city().timeZone),
    ]
      .filter(Boolean)
      .join(" · "),
  );

  const hasCoords = () => city().latitude !== 0 || city().longitude !== 0;

  return (
    <section
      class={["place-hero mb-6 sm:mb-8", { "place-hero--bare": !photo() }]}
      style={photo()?.dominantColor ? { "--place-color": photo()!.dominantColor } : undefined}
      aria-label={`About ${city().name}`}
    >
      <Show when={photo()}>
        {(p) => (
          <img
            class="place-hero__photo"
            src={p().blurredUrl}
            width={p().width || undefined}
            height={p().height || undefined}
            alt=""
            decoding="async"
            fetchpriority="high"
            data-loaded={loaded() ? "true" : "false"}
            onLoad={() => setLoaded(true)}
          />
        )}
      </Show>
      <div class="place-hero__scrim" aria-hidden="true" />

      <div class="mx-auto flex h-full w-full max-w-6xl flex-col justify-end px-4 pb-3 sm:px-6 sm:pb-4">
        <div class="flex items-end justify-between gap-4">
          <div class="min-w-0">
            <h1
              class={[
                "place-hero__title",
                { "place-hero__title--outfit": !fitsTitleFont(city().name) },
              ]}
            >
              {city().name}
            </h1>
            <p class="mt-3 text-sm text-hero-foreground/85 sm:text-base">{subline()}</p>
            <Show when={hasCoords()}>
              <p class="mt-1 font-coord text-[10px] uppercase tracking-[0.2em] text-hero-foreground/60">
                {formatCoord(city().latitude, city().longitude)}
              </p>
            </Show>
          </div>

          <Show when={props.brief.current}>
            {(c) => (
              <div class="shrink-0 text-right">
                <p class="flex items-center justify-end gap-2 font-display text-4xl tabular-nums sm:text-5xl">
                  <Dynamic
                    component={conditionIcon(c().condition || c().conditionCode)}
                    class="h-7 w-7 text-hero-foreground/80"
                    aria-hidden="true"
                  />
                  {Math.round(c().tempC)}°
                </p>
                <p class="mt-1 text-xs text-hero-foreground/75">{c().condition}</p>
              </div>
            )}
          </Show>
        </div>

        <div class="place-hero__credit mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-hero-foreground/60">
          <Show when={photo()} fallback={<span />}>
            {(p) => (
              <Show when={p().sourceUrl} fallback={<span>{photoCredit(p())}</span>}>
                <a href={p().sourceUrl} target="_blank" rel="noopener">
                  {photoCredit(p())}
                </a>
              </Show>
            )}
          </Show>
          <span class="flex items-center gap-2">
            <Show when={heroSaysEstimated(props.brief)}>
              <span>Estimated weather</span>
            </Show>
            <Show when={props.brief.attribution}>
              {(a) => (
                <a
                  href={a().legalUrl || undefined}
                  target="_blank"
                  rel="noopener"
                  class="inline-flex items-center gap-1.5"
                >
                  <Show when={a().logoDarkUrl} fallback={<>Weather: {a().serviceName}</>}>
                    <img src={a().logoDarkUrl} alt={a().serviceName} class="h-3" />
                  </Show>
                </a>
              )}
            </Show>
          </span>
        </div>
      </div>
    </section>
  );
}

/**
 * The `none` tier: nothing to describe and nothing asked on load. One tap
 * asks the browser for a position; the hero follows from it.
 */
export function PlaceLocateBand(props: { onLocate: () => void; busy: boolean; error?: string }) {
  return (
    <section
      class="loci-card mb-6 flex flex-wrap items-center justify-between gap-3 px-5 py-3"
      aria-label="See where you are"
    >
      <p class="text-sm text-muted-foreground">
        See where you are: the weather, the places, what people eat.
        <Show when={props.error}>
          <span class="ml-1 text-foreground">{props.error}</span>
        </Show>
      </p>
      <button
        type="button"
        onClick={() => props.onLocate()}
        disabled={props.busy}
        class="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-primary hover:underline disabled:opacity-60 active:scale-[0.98]"
      >
        <MapPin class="h-4 w-4" aria-hidden="true" />
        {props.busy ? "Locating…" : "Use my location"}
      </button>
    </section>
  );
}
