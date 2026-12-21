import { Show } from "solid-js";
import { Badge } from "~/ui/badge";
import { Button } from "~/ui/button";
import type { TripStamp } from "~/lib/trips/progress";

/**
 * Under the trip hero: how far the owner has walked, the Finished stamp once
 * the trip is, and what it earned. Draws nothing with nothing to say.
 */
export default function TripProgressLine(props: {
  line?: string;
  stamp?: TripStamp;
  left: number;
  earned?: string;
  onPickUp?: () => void;
}) {
  return (
    <Show when={props.line || props.stamp || props.earned}>
      <section data-testid="trip-progress" class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Show
          when={props.stamp}
          fallback={
            <Show when={props.line}>
              <p class="font-coord text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                {props.line}
              </p>
            </Show>
          }
        >
          {(stamp) => (
            <>
              <Badge
                variant="secondary"
                data-testid="trip-stamp"
                class="font-coord text-[10px] uppercase tracking-[0.12em]"
              >
                {stamp().text}
              </Badge>
              <Show when={stamp().tail}>
                <span class="font-coord text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                  {stamp().tail}
                </span>
              </Show>
            </>
          )}
        </Show>
        <Show when={props.onPickUp && props.left > 0}>
          <Button variant="outline" size="sm" class="min-h-11" onClick={() => props.onPickUp?.()}>
            {props.stamp ? "Pick up" : "Pick up where you left off"}
          </Button>
        </Show>
        <Show when={props.earned}>
          {/*
            A 44 px target (8 + 20 + 16) from padding; the margins take it back, so the line
            sits where it did. The top stops at the row gap, the bottom inside the section's
            mb-4, and a wrapped line still grows its row.
          */}
          <a
            href="/achievements"
            class="-mb-4 -mt-2 basis-full pb-4 pt-2 text-sm text-muted-foreground hover:underline"
          >
            {props.earned}
          </a>
        </Show>
      </section>
    </Show>
  );
}
