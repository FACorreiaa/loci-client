import { Show } from "solid-js";
import { Button } from "~/ui/button";

/**
 * Above day 1: how many open stops the owner has already seen on another trip,
 * and the one tap that ticks them all. Draws nothing for none.
 */
export default function SeenBeforeLine(props: {
  count: number;
  busy: boolean;
  online: boolean;
  onMark: () => void;
}) {
  return (
    <Show when={props.count > 0}>
      <section
        data-testid="seen-before"
        class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground"
      >
        <p>You've already seen {props.count} of these places.</p>
        <Button
          variant="outline"
          size="sm"
          class="min-h-11"
          disabled={props.busy || !props.online}
          aria-label={
            props.count === 1
              ? "Mark the place you've already seen"
              : `Mark ${props.count} places you've already seen`
          }
          onClick={() => props.onMark()}
        >
          {props.count === 1 ? "Mark it seen" : "Mark them seen"}
        </Button>
      </section>
    </Show>
  );
}
