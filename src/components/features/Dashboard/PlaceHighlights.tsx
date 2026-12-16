// A few places worth seeing in the hero's city, from Loci's own catalogue:
// one large and four small, every picture credited. Hidden with fewer than
// three, because a "highlights" of two reads as an empty shelf.
import { createMemo, For, Show } from "solid-js";
import type { PlaceHighlight } from "~/lib/api/placeBrief";
import { bearingLabel, commonsThumb } from "~/lib/dashboard/place-hero";

export const HIGHLIGHTS_MIN = 3;
const SHOWN = 5;

function Tile(props: {
  h: PlaceHighlight;
  large: boolean;
  from?: { latitude: number; longitude: number };
}) {
  const meta = () =>
    [props.h.category, props.from ? bearingLabel(props.from, props.h) : ""]
      .filter(Boolean)
      .join(" · ");
  return (
    <figure class={["min-w-0", { "sm:row-span-2": props.large }]}>
      <a
        href={`/places/${encodeURIComponent(props.h.poiId)}`}
        class="group block overflow-hidden rounded-xl border border-border bg-muted active:scale-[0.99]"
      >
        <img
          src={commonsThumb(props.h.imageUrl, props.large ? 960 : 500)}
          alt=""
          loading="lazy"
          decoding="async"
          class={[
            "w-full object-cover transition-opacity group-hover:opacity-90",
            props.large
              ? "aspect-[4/3] sm:aspect-auto sm:h-[22rem]"
              : "aspect-[4/3] sm:h-[10.25rem]",
          ]}
        />
      </a>
      <figcaption class="mt-2 min-w-0">
        <a
          href={`/places/${encodeURIComponent(props.h.poiId)}`}
          class={[
            "block truncate text-foreground hover:underline",
            props.large ? "font-display text-lg" : "text-sm",
          ]}
        >
          {props.h.name}
        </a>
        <Show when={meta()}>
          <span class="block truncate font-coord text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
            {meta()}
          </span>
        </Show>
        <Show when={props.h.imageAuthor}>
          <a
            href={props.h.imageSourceUrl || undefined}
            target="_blank"
            rel="noopener"
            class="block truncate text-[10px] text-muted-foreground hover:underline"
          >
            Photo: {props.h.imageAuthor}
            {props.h.imageLicence ? `, ${props.h.imageLicence}` : ""}
          </a>
        </Show>
      </figcaption>
    </figure>
  );
}

export default function PlaceHighlights(props: {
  city: string;
  highlights: PlaceHighlight[];
  /** The traveller's own fix, in the device tier only. */
  from?: { latitude: number; longitude: number };
}) {
  const shown = createMemo(() => props.highlights.filter((h) => h.imageUrl).slice(0, SHOWN));
  return (
    <Show when={shown().length >= HIGHLIGHTS_MIN}>
      <section class="mb-8" aria-label={`Places in ${props.city}`}>
        <p class="kicker mb-3">Worth seeing in {props.city}</p>
        <div class="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
          <For each={shown()}>{(h, i) => <Tile h={h} large={i() === 0} from={props.from} />}</For>
        </div>
      </section>
    </Show>
  );
}
