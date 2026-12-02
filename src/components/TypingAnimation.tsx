import { createEffect } from "solid-js";
import { useStreamingText } from "~/lib/hooks/useStreamingText";
import type { JSX } from "@solidjs/web";

interface TypingAnimationProps {
  text: string;
  speed?: number;
}

export function TypingAnimation(props: TypingAnimationProps): JSX.Element {
  const [text, startStreaming] = useStreamingText("", () => props.speed || 50);

  createEffect(() => {
    if (props.text) {
      startStreaming(props.text);
    }
  });

  return <p>{text()}</p>;
}
