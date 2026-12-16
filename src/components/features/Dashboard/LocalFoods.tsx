// What people eat in the hero's city, as a typographic list. The dashboard only
// ever asks for what the server already holds (`cachedOnly`, free); writing a
// new city's gastronomy costs a model call, so that waits for a tap.
import { createMemo, createSignal, For, Show } from "solid-js";
import { ArrowRight, Loader2 } from "~/ui/icons";
import { useCachedCityGastronomy, useCityGastronomy } from "~/lib/api/gastronomy";
import type { CityGastronomy } from "~/lib/api/types";

const SHOWN = 6;

const topDishes = (g: CityGastronomy) =>
  [...g.dishes].sort((a, b) => Number(b.is_signature) - Number(a.is_signature)).slice(0, SHOWN);

export default function LocalFoods(props: { city: string }) {
  const cached = useCachedCityGastronomy(() => props.city);
  const [asked, setAsked] = createSignal(false);
  const full = useCityGastronomy(() => props.city, asked);

  const gastronomy = createMemo(() => cached.data ?? full.data);
  const notCached = () => cached.data === null && !full.data;

  return (
    <Show
      when={gastronomy()}
      fallback={
        <Show when={notCached()}>
          <section class="mb-8" aria-label={`Food in ${props.city}`}>
            <button
              type="button"
              onClick={() => setAsked(true)}
              disabled={full.isFetching}
              class="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline disabled:opacity-60 active:scale-[0.98]"
            >
              <Show
                when={full.isFetching}
                fallback={
                  <>
                    See what {props.city} eats
                    <ArrowRight class="h-4 w-4" aria-hidden="true" />
                  </>
                }
              >
                <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
                Asking about {props.city}…
              </Show>
            </button>
            <Show when={full.isError}>
              <p role="alert" class="mt-1 text-xs text-muted-foreground">
                Couldn't get that just now. Try again in a moment.
              </p>
            </Show>
          </section>
        </Show>
      }
    >
      {(g) => (
        <section class="mb-8" aria-label={`Food in ${props.city}`}>
          <p class="kicker mb-3">What {props.city} eats</p>
          <ul class="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <For each={topDishes(g())}>
              {(d) => (
                <li class="min-w-0 border-t border-border pt-3">
                  <p class="font-display text-lg text-foreground">{d.name}</p>
                  <Show when={d.local_name && d.local_name !== d.name}>
                    <p class="text-xs italic text-muted-foreground">{d.local_name}</p>
                  </Show>
                  <Show when={d.description}>
                    <p class="mt-1 line-clamp-2 text-sm text-muted-foreground">{d.description}</p>
                  </Show>
                </li>
              )}
            </For>
          </ul>
          <a
            href={`/gastronomy?cityName=${encodeURIComponent(props.city)}`}
            class="mt-4 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline active:scale-[0.98]"
          >
            Where to eat it
            <ArrowRight class="h-4 w-4" aria-hidden="true" />
          </a>
        </section>
      )}
    </Show>
  );
}
