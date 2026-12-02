import { cn } from "~/lib/utils";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import type { ToggleGroupItemProps, ToggleGroupRootProps } from "@kobalte/core/toggle-group";
import { ToggleGroup as ToggleGroupPrimitive } from "@kobalte/core/toggle-group";
import type { VariantProps } from "class-variance-authority";
import type { Accessor } from "solid-js";
import { createContext, omit, useContext } from "solid-js";
import { toggleVariants } from "./toggle";
import type { ValidComponent } from "@solidjs/web";

/**
 * Multi-select toggle group.
 *
 * Added because the map legend needs several layers on at once, and the only
 * grouped control in the app was a Kobalte radiogroup hand-rolled in
 * GlobeControls — which is single-select by construction. Styling reuses
 * `toggleVariants` so a grouped toggle and a standalone one cannot drift apart.
 */
const defaultVariants: VariantProps<typeof toggleVariants> = {
  size: "default",
  variant: "default",
};

// `null`, not default-less: in Solid 2 a default-less context throws
// ContextNotFoundError when read without a provider; `null` keeps this read optional.
const ToggleGroupContext = createContext<Accessor<VariantProps<typeof toggleVariants>> | null>(
  null,
);

type toggleGroupProps<T extends ValidComponent = "div"> = ToggleGroupRootProps<T> &
  VariantProps<typeof toggleVariants> & {
    class?: string;
    children?: import("@solidjs/web").JSX.Element;
  };

export const ToggleGroup = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, toggleGroupProps<T>>,
) => {
  const p = props as toggleGroupProps;
  const rest = omit(p, "class", "children", "size", "variant");

  return (
    <ToggleGroupPrimitive class={cn("flex items-center justify-center gap-1", p.class)} {...rest}>
      {/* eslint-disable-next-line solid/reactivity -- an accessor for the context: consumers read it inside their own tracked scopes */}
      <ToggleGroupContext value={() => ({ size: p.size, variant: p.variant })}>
        {p.children}
      </ToggleGroupContext>
    </ToggleGroupPrimitive>
  );
};

type toggleGroupItemProps<T extends ValidComponent = "button"> = ToggleGroupItemProps<T> &
  VariantProps<typeof toggleVariants> & {
    class?: string;
  };

export const ToggleGroupItem = <T extends ValidComponent = "button">(
  props: PolymorphicProps<T, toggleGroupItemProps<T>>,
) => {
  const p = props as toggleGroupItemProps;
  const rest = omit(p, "class", "size", "variant");
  // The context is absent when an item is used outside a group, which is a
  // legitimate thing to do; fall back rather than crash.
  const context = useContext(ToggleGroupContext);
  const variants = () => context?.() ?? defaultVariants;

  return (
    <ToggleGroupPrimitive.Item
      class={cn(
        toggleVariants({
          variant: variants().variant ?? p.variant,
          size: variants().size ?? p.size,
        }),
        p.class,
      )}
      {...rest}
    />
  );
};
