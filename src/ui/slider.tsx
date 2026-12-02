import type { SliderRootProps } from "@kobalte/core/slider";

import { Slider as SliderPrimitive, useSliderContext } from "@kobalte/core/slider";
import { createEffect, For, omit } from "solid-js";
import { cn } from "~/lib/utils";
import type { JSX } from "@solidjs/web";

type RangeSliderProps = Omit<SliderRootProps, "class"> & {
  class?: string;
  /** Accessible name for each thumb, in order ("Minimum price", ...). */
  thumbLabels: string[];
  label?: JSX.Element;
};

/**
 * Works around a Kobalte 2.0.0 bug: each thumb marks itself editable in
 * `onSettled` using its index in the thumb collection, but under Solid 2 the
 * collection registration (an effect) has not landed yet, so the index is -1
 * and the real thumb is never marked. An uneditable thumb ignores the keyboard
 * and dragging, so the slider would look right and do nothing.
 *
 * This marks thumb `index` editable once the collection has registered it.
 * Thumbs register in DOM order, which is the `<For>` order below. Remove it
 * when Kobalte fixes the race (check by deleting this and running
 * PriceRangeFilter.test.tsx's keyboard test).
 */
function EnableThumb(props: { index: number }) {
  const slider = useSliderContext();
  createEffect(
    () => slider.thumbs().length > props.index && !slider.state.isDisabled(),
    (registered) => {
      if (registered && !slider.state.isThumbEditable(props.index)) {
        slider.state.setThumbEditable(props.index, true);
      }
    },
  );
  return null;
}

/**
 * A one- or two-thumb slider on Kobalte's Slider: keyboard (arrows, Page
 * Up/Down, Home/End) and screen-reader support come from the primitive.
 */
export const RangeSlider = (props: RangeSliderProps) => {
  const rest = omit(props, "class", "thumbLabels", "label");
  return (
    <SliderPrimitive
      class={cn("relative flex w-full touch-none select-none flex-col gap-2", props.class)}
      {...rest}
    >
      {props.label}
      <SliderPrimitive.Track class="relative h-1.5 w-full grow rounded-full bg-muted">
        <SliderPrimitive.Fill class="absolute h-full rounded-full bg-primary" />
        <For each={props.thumbLabels}>
          {(label, i) => (
            <SliderPrimitive.Thumb
              aria-label={label}
              class="-top-[5px] block size-4 rounded-full border-2 border-primary bg-background shadow transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
            >
              <SliderPrimitive.Input />
              <EnableThumb index={i()} />
            </SliderPrimitive.Thumb>
          )}
        </For>
      </SliderPrimitive.Track>
    </SliderPrimitive>
  );
};
