import { Show } from "solid-js";
import { useTripStampShown } from "~/lib/api/entitlements";
import { stampText } from "~/lib/trips/progress";
import { cn } from "~/lib/utils";

/**
 * "Finished 3 Mar · over 2 visits" / "Every stop · 12 Apr · over 3 visits" as one
 * mono line. Takes only the facts a shared page holds, and draws nothing without
 * a finish or when the stamp is not to be shown.
 */
export default function TripStampLine(props: {
  finishedAt?: string;
  everyStop?: boolean;
  everyStopAt?: string;
  visits?: number;
  tone?: "hero" | "card";
  class?: string;
}) {
  const shown = useTripStampShown();
  const text = () => (shown() ? stampText(props, new Date()) : undefined);
  return (
    <Show when={text()}>
      {(t) => (
        <p
          data-testid="trip-stamp"
          class={cn(
            "font-coord text-[10px] uppercase tracking-[0.12em]",
            props.tone === "hero" ? "text-hero-foreground/75" : "text-muted-foreground",
            props.class,
          )}
        >
          {t()}
        </p>
      )}
    </Show>
  );
}
