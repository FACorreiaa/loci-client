import { cn } from "../cn";
import type { AlertRootProps } from "@kobalte/core/alert";
import { Alert as AlertPrimitive } from "@kobalte/core/alert";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import type { VariantProps } from "class-variance-authority";
import { cva } from "class-variance-authority";
import { omit } from "solid-js";
import type { ComponentProps, ValidComponent } from "@solidjs/web";

export const alertVariants = cva(
  "relative w-full rounded-lg border px-4 py-3 text-sm [&:has(svg)]:pl-11 [&>svg+div]:translate-y-[-3px] [&>svg]:absolute [&>svg]:left-4 [&>svg]:top-4 [&>svg]:text-foreground",
  {
    variants: {
      variant: {
        default: "bg-background text-foreground",
        destructive:
          "border-destructive/50 text-destructive dark:border-destructive [&>svg]:text-destructive",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

type alertProps<T extends ValidComponent = "div"> = AlertRootProps<T> &
  VariantProps<typeof alertVariants> & {
    class?: string;
  };

export const Alert = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, alertProps<T>>,
) => {
  const p = props as alertProps;
  const rest = omit(p, "class", "variant");

  return (
    <AlertPrimitive
      class={cn(
        alertVariants({
          variant: props.variant,
        }),
        p.class,
      )}
      {...rest}
    />
  );
};

export const AlertTitle = (props: ComponentProps<"div">) => {
  const rest = omit(props, "class");

  return <div class={cn("font-medium leading-5 tracking-tight", props.class)} {...rest} />;
};

export const AlertDescription = (props: ComponentProps<"div">) => {
  const rest = omit(props, "class");

  return <div class={cn("text-sm [&_p]:leading-relaxed", props.class)} {...rest} />;
};
