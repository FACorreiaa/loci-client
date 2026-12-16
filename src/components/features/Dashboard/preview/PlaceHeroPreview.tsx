// The place hero on fixture places, for design review and screenshots.
// `?place=<id>` picks a place, `?theme=light|dark` the appearance, and
// `?bare=1` hides the switcher so a screenshot shows only the dashboard part.
import { createMemo, For, onSettled, Show } from "solid-js";
import { useSearchParams } from "@solidjs/router";
import { useQueryClient } from "@tanstack/solid-query";
import { useTheme } from "~/contexts/ThemeContext";
import { PlaceHero, PlaceLocateBand } from "../PlaceHero";
import ForecastRow from "../ForecastRow";
import PlaceHighlights from "../PlaceHighlights";
import LocalFoods from "../LocalFoods";
import { PREVIEW_NOW, PREVIEW_PLACES } from "./place-fixtures";

export default function PlaceHeroPreview() {
  const [params] = useSearchParams<{ place?: string; theme?: string; bare?: string }>();
  const theme = useTheme();
  const queryClient = useQueryClient();

  const place = createMemo(
    () => PREVIEW_PLACES.find((p) => p.id === params.place) ?? PREVIEW_PLACES[0],
  );

  // Food lists come from the query cache, as on the dashboard; seed it so the
  // preview never asks the server.
  for (const p of PREVIEW_PLACES) {
    if (p.brief && p.food !== undefined) {
      queryClient.setQueryData(
        ["gastronomy", "cached-only", p.brief.city.name.toLowerCase()],
        p.food,
      );
    }
  }

  onSettled(() => {
    if (params.theme === "light" || params.theme === "dark") theme.setTheme(params.theme);
  });

  return (
    <div class="min-h-[100dvh] bg-background text-foreground">
      <Show when={params.bare !== "1"}>
        <nav class="flex flex-wrap gap-2 px-4 py-3 text-xs" aria-label="Fixture places">
          <For each={PREVIEW_PLACES}>
            {(p) => (
              <a
                href={`?place=${p.id}${params.theme ? `&theme=${params.theme}` : ""}`}
                class={[
                  "loci-chip--surface rounded-full px-3 py-1",
                  { "ring-2 ring-ring": p.id === place().id },
                ]}
              >
                {p.label}
              </a>
            )}
          </For>
        </nav>
      </Show>

      <Show when={place().brief}>{(b) => <PlaceHero brief={b()} now={PREVIEW_NOW} />}</Show>
      <div
        class={[
          "mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6",
          place().brief ? "pt-0" : "pt-8 sm:pt-12",
        ]}
      >
        <Show when={!place().brief}>
          <PlaceLocateBand onLocate={() => {}} busy={false} />
        </Show>
        <div class="mb-6 rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
          The question box ("Where next") sits here on the dashboard.
        </div>
        <Show when={place().brief}>
          {(b) => (
            <>
              <ForecastRow brief={b()} now={PREVIEW_NOW} />
              <Show when={place().highlights}>
                {(h) => (
                  <PlaceHighlights city={b().city.name} highlights={h()} from={place().from} />
                )}
              </Show>
              <Show when={place().food !== undefined}>
                <LocalFoods city={b().city.name} />
              </Show>
            </>
          )}
        </Show>
      </div>
    </div>
  );
}
