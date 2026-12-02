import { cn } from "../cn";
import type { ImageFallbackProps, ImageImgProps, ImageRootProps } from "@kobalte/core/image";
import { Image as ImagePrimitive } from "@kobalte/core/image";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import { omit } from "solid-js";
import type { ValidComponent } from "@solidjs/web";

type imageRootProps<T extends ValidComponent = "span"> = ImageRootProps<T> & {
  class?: string;
};

export const ImageRoot = <T extends ValidComponent = "span">(
  props: PolymorphicProps<T, imageRootProps<T>>,
) => {
  const p = props as imageRootProps;
  const rest = omit(p, "class");

  return (
    <ImagePrimitive
      class={cn("relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full", p.class)}
      {...rest}
    />
  );
};

type imageProps<T extends ValidComponent = "img"> = ImageImgProps<T> & {
  class?: string;
};

export const Image = <T extends ValidComponent = "img">(
  props: PolymorphicProps<T, imageProps<T>>,
) => {
  const p = props as imageProps;
  const rest = omit(p, "class");

  return <ImagePrimitive.Img class={cn("aspect-square h-full w-full", p.class)} {...rest} />;
};

type imageFallbackProps<T extends ValidComponent = "span"> = ImageFallbackProps<T> & {
  class?: string;
};

export const ImageFallback = <T extends ValidComponent = "span">(
  props: PolymorphicProps<T, imageFallbackProps<T>>,
) => {
  const p = props as imageFallbackProps;
  const rest = omit(p, "class");

  return (
    <ImagePrimitive.Fallback
      class={cn("flex h-full w-full items-center justify-center rounded-full bg-muted", p.class)}
      {...rest}
    />
  );
};
