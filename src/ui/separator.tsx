import { cn } from "~/lib/utils";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import type { SeparatorRootProps } from "@kobalte/core/separator";
import { Separator as SeparatorPrimitive } from "@kobalte/core/separator";
import { omit } from "solid-js";
import type { ValidComponent } from "@solidjs/web";

type separatorProps<T extends ValidComponent = "hr"> = SeparatorRootProps<T> & {
  class?: string;
};

export const Separator = <T extends ValidComponent = "hr">(
  props: PolymorphicProps<T, separatorProps<T>>,
) => {
  const p = props as separatorProps;
  const rest = omit(p, "class");

  return (
    <SeparatorPrimitive
      class={cn(
        "shrink-0 bg-border",
        "data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full",
        "data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px",
        p.class,
      )}
      {...rest}
    />
  );
};
