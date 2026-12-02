import { cn } from "~/lib/utils";
import type {
  AccordionContentProps,
  AccordionItemProps,
  AccordionTriggerProps,
} from "@kobalte/core/accordion";
import { Accordion as AccordionPrimitive } from "@kobalte/core/accordion";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import { type ParentProps, omit } from "solid-js";
import type { ValidComponent } from "@solidjs/web";

export const Accordion = AccordionPrimitive;

type accordionItemProps<T extends ValidComponent = "div"> = AccordionItemProps & {
  class?: string;
};

export const AccordionItem = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, accordionItemProps<T>>,
) => {
  const p = props as accordionItemProps;
  const rest = omit(p, "class");

  return <AccordionPrimitive.Item class={cn("border-b border-border", p.class)} {...rest} />;
};

type accordionTriggerProps<T extends ValidComponent = "button"> = ParentProps<
  AccordionTriggerProps<T> & {
    class?: string;
  }
>;

export const AccordionTrigger = <T extends ValidComponent = "button">(
  props: PolymorphicProps<T, accordionTriggerProps<T>>,
) => {
  const p = props as accordionTriggerProps;
  const rest = omit(p, "class", "children");

  return (
    <AccordionPrimitive.Header class="flex" as="div">
      <AccordionPrimitive.Trigger
        class={cn(
          "flex flex-1 items-center justify-between py-4 text-sm font-medium transition-all",
          "text-foreground",
          "hover:text-primary",
          "bg-inherit",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          "[&[data-expanded]>svg]:rotate-180",
          p.class,
        )}
        {...rest}
      >
        {p.children}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          class="h-4 w-4 text-muted-foreground transition-transform duration-200"
        >
          <path
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="m6 9l6 6l6-6"
          />
          <title>Arrow</title>
        </svg>
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  );
};

type accordionContentProps<T extends ValidComponent = "div"> = ParentProps<
  AccordionContentProps<T> & {
    class?: string;
  }
>;

export const AccordionContent = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, accordionContentProps<T>>,
) => {
  const p = props as accordionContentProps;
  const rest = omit(p, "class", "children");

  return (
    <AccordionPrimitive.Content
      class={cn(
        "animate-accordion-up overflow-hidden text-sm",
        "text-muted-foreground",
        "data-[expanded]:animate-accordion-down",
        p.class,
      )}
      {...rest}
    >
      <div class="pb-4 pt-0">{p.children}</div>
    </AccordionPrimitive.Content>
  );
};
