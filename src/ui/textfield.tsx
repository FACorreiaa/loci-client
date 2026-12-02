import { cn } from "~/lib/utils";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import type {
  TextFieldDescriptionProps,
  TextFieldErrorMessageProps,
  TextFieldInputProps,
  TextFieldLabelProps,
  TextFieldRootProps,
} from "@kobalte/core/text-field";
import { TextField as TextFieldPrimitive } from "@kobalte/core/text-field";
import { cva } from "class-variance-authority";
import type { VoidProps } from "solid-js";
import { omit } from "solid-js";
import type { ValidComponent } from "@solidjs/web";

type textFieldProps<T extends ValidComponent = "div"> = TextFieldRootProps<T> & {
  class?: string;
};

export const TextFieldRoot = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, textFieldProps<T>>,
) => {
  const p = props as textFieldProps;
  const rest = omit(p, "class");

  return <TextFieldPrimitive class={cn("space-y-1", p.class)} {...rest} />;
};

export const textfieldLabel = cva(
  "text-sm data-[disabled]:cursor-not-allowed data-[disabled]:opacity-70 font-medium",
  {
    variants: {
      label: {
        true: "data-[invalid]:text-destructive",
      },
      error: {
        true: "text-destructive text-xs",
      },
      description: {
        true: "font-normal text-muted-foreground",
      },
    },
    defaultVariants: {
      label: true,
    },
  },
);

type textFieldLabelProps<T extends ValidComponent = "label"> = TextFieldLabelProps<T> & {
  class?: string;
};

export const TextFieldLabel = <T extends ValidComponent = "label">(
  props: PolymorphicProps<T, textFieldLabelProps<T>>,
) => {
  const p = props as textFieldLabelProps;
  const rest = omit(p, "class");

  return <TextFieldPrimitive.Label class={cn(textfieldLabel(), p.class)} {...rest} />;
};

type textFieldErrorMessageProps<T extends ValidComponent = "div"> =
  TextFieldErrorMessageProps<T> & {
    class?: string;
  };

export const TextFieldErrorMessage = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, textFieldErrorMessageProps<T>>,
) => {
  const p = props as textFieldErrorMessageProps;
  const rest = omit(p, "class");

  return (
    <TextFieldPrimitive.ErrorMessage
      class={cn(textfieldLabel({ error: true }), p.class)}
      {...rest}
    />
  );
};

type textFieldDescriptionProps<T extends ValidComponent = "div"> = TextFieldDescriptionProps & {
  class?: string;
};

export const TextFieldDescription = <T extends ValidComponent = "div">(
  props: PolymorphicProps<T, textFieldDescriptionProps<T>>,
) => {
  const p = props as textFieldDescriptionProps;
  const rest = omit(p, "class");

  return (
    <TextFieldPrimitive.Description
      class={cn(textfieldLabel({ description: true, label: false }), p.class)}
      {...rest}
    />
  );
};

/**
 * The text-field look, for native inputs and selects that are not Kobalte
 * fields (date pickers, selects, comboboxes). One definition, so a control
 * looks the same wherever it sits.
 */
export const fieldControlClass = cn(
  "flex h-10 w-full rounded-lg px-3 py-2 text-sm transition-shadow",
  "border border-input bg-background text-foreground",
  "shadow-sm",
  "placeholder:text-muted-foreground",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
  "disabled:cursor-not-allowed disabled:opacity-50",
);

type textFieldInputProps<T extends ValidComponent = "input"> = VoidProps<
  TextFieldInputProps<T> & {
    class?: string;
  }
>;

export const TextField = <T extends ValidComponent = "input">(
  props: PolymorphicProps<T, textFieldInputProps<T>>,
) => {
  const p = props as textFieldInputProps;
  const rest = omit(p, "class");

  return (
    <TextFieldPrimitive.Input
      class={cn(
        fieldControlClass,
        "file:border-0 file:bg-transparent file:text-sm file:font-medium",
        p.class,
      )}
      {...rest}
    />
  );
};
