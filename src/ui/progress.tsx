import { cn } from "~/lib/utils";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import type { ProgressRootProps } from "@kobalte/core/progress";
import { Progress as ProgressPrimitive } from "@kobalte/core/progress";
import type { ParentProps } from "solid-js";
import { omit } from "solid-js";
import type { ValidComponent } from "@solidjs/web";

export const ProgressLabel = ProgressPrimitive.Label;
export const ProgressValueLabel = ProgressPrimitive.ValueLabel;

type progressProps<T extends ValidComponent = "div"> = ParentProps<
  ProgressRootProps<T> & {
    class?: string;
  }
>;

export const Progress = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, progressProps<T>>,
) => {
  const p = props as progressProps;
  const rest = omit(p, "class", "children");

  return (
    <ProgressPrimitive class={cn("flex w-full flex-col gap-2", p.class)} {...rest}>
      {p.children}
      <ProgressPrimitive.Track
        class={cn(
          "h-2.5 overflow-hidden rounded-full",
          // Theme-aware track styling
          "bg-secondary border border-border",
        )}
      >
        <ProgressPrimitive.Fill
          class={cn(
            "h-full w-[--kb-progress-fill-width] transition-all duration-500 ease-out",
            // Theme-aware fill
            "bg-primary",
            "data-[progress=complete]:bg-accent",
          )}
        />
      </ProgressPrimitive.Track>
    </ProgressPrimitive>
  );
};
