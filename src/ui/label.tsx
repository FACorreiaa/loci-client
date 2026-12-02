import { cn } from "~/lib/utils";
import { splitProps } from "solid-js";
import type { ComponentProps } from "@solidjs/web";

type LabelProps = ComponentProps<"label"> & {
  class?: string;
};

export const Label = (props: LabelProps) => {
  const [local, rest] = splitProps(props, ["class"]);

  return (
    <label
      class={cn(
        "text-sm font-medium leading-none",
        "text-foreground",
        "peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
        local.class,
      )}
      {...rest}
    />
  );
};
