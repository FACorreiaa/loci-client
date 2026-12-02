import { createEffect } from "solid-js";
import { useStreamingText } from "~/lib/hooks/useStreamingText";
import type { JSX } from "@solidjs/web";

interface TypingAnimationProps {
  text: string;
  speed?: number;
}

export function TypingAnimation(props: TypingAnimationProps): JSX.Element {
  const [text, startStreaming] = useStreamingText("", () => props.speed || 50);

  createEffect(
    () => props.text,
    (next) => {
      if (next) startStreaming(next);
    },
  );

  return <p>{text()}</p>;
}
