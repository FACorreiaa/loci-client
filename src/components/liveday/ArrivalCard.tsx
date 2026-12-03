export interface ArrivalCardProps {
  name: string;
  onDone: () => void;
  onNotYet: () => void;
}

/** "You're at X. Done?" It offers and nothing more: the traveller's tap is what ticks the stop. */
export default function ArrivalCard(props: ArrivalCardProps) {
  return (
    <div class="ld-card" role="alertdialog" aria-labelledby="ld-arrival-title">
      <p class="font-coord text-[0.6875rem] uppercase tracking-wider text-muted-foreground">
        You're here
      </p>
      <p id="ld-arrival-title" class="mt-1 text-base font-semibold leading-snug">
        You're at {props.name}. Done?
      </p>
      <div class="mt-3 flex gap-2">
        <button
          type="button"
          class="ld-chip-btn ld-focus flex-1 justify-center"
          data-strong
          onClick={() => props.onDone()}
        >
          Done
        </button>
        <button
          type="button"
          class="ld-chip-btn ld-focus flex-1 justify-center"
          onClick={() => props.onNotYet()}
        >
          Not yet
        </button>
      </div>
    </div>
  );
}
