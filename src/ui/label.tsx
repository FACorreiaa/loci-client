import { cn } from "~/lib/utils";
import { omit } from "solid-js";
import type { ComponentProps } from "@solidjs/web";

type LabelProps = ComponentProps<"label"> & {
  class?: string;
};

export const Label = (props: LabelProps) => {
  const rest = omit(props, "class");

  return (
    <label
      class={cn(
        "text-sm font-medium leading-none",
        "text-foreground",
        "peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
        props.class,
      )}
      {...rest}
    />
  );
};
