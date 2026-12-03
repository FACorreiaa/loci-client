/**
 * Day / Overview, as Overview shows it. (The day screen carries its own
 * "Overview" at the end of its day tabs.)
 */
export default function TripViewSwitch(props: { onDay: () => void; class?: string }) {
  const item = "inline-flex min-h-[44px] items-center rounded-lg px-4 text-sm font-medium";
  return (
    <div
      class={`no-print inline-flex rounded-xl border border-border bg-muted/50 p-1 ${props.class ?? ""}`}
      role="group"
      aria-label="How to look at this trip"
    >
      <button
        type="button"
        class={`${item} text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
        data-testid="trip-view-day"
        onClick={() => props.onDay()}
      >
        Day
      </button>
      <span class={`${item} bg-card font-semibold text-foreground shadow-sm`} aria-current="page">
        Overview
      </span>
    </div>
  );
}
