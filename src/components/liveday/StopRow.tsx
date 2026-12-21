import { createSignal, For, Show } from "solid-js";
import type { TripDay } from "@/lib/api/trips";
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  Lock,
  SkipForward,
  Trash2,
  Undo2,
} from "~/ui/icons";
import type { LiveStop, StopStatus } from "@/lib/liveday/types";
import type { ShownLeg } from "./controller";
import { aria, formatDistance, formatTime } from "./format";

export interface StopRowProps {
  stop: LiveStop;
  /** The letter on the row and on its pin. */
  label: string;
  /** Its place among the stops still to do, and how many of those there are. */
  index: number;
  count: number;
  /** Done or skipped: dimmed, ticked back from here, never dragged. */
  folded?: boolean;
  /** The leg that arrives here, when the stop is on the route. */
  leg?: ShownLeg;
  /** The stop to go to now: the one place the strong colour is used. */
  next: boolean;
  selected: boolean;
  /** The traveller may tick, skip and remove. */
  canEdit: boolean;
  /** The order can be changed right now (owner, and online). */
  canReorder: boolean;
  canRemove: boolean;
  /** The server locks stops, and the order can be changed right now. */
  canLock?: boolean;
  onLock?: (locked: boolean) => void;
  onSelect: () => void;
  onMark: (status: StopStatus) => void;
  onMove: (dir: -1 | 1) => void;
  /** The trip's other days; a stop can be moved to the end of one. */
  otherDays: readonly Pick<TripDay, "id" | "dayNumber">[];
  onMoveToDay: (dayId: string) => void;
  onRemove: () => void;
  onGrab: (e: PointerEvent) => void;
  /** The leftovers walk: the second action reads "Not now". */
  leftovers?: boolean;
  /** A fix or an edit just added or changed this stop. */
  highlight?: "added" | "changed";
}

const off = (status: StopStatus) => status !== "open";

/**
 * One stop of the day: the leg before it, its letter, its name, and the tick.
 * The rest (skip, move, remove) opens under the row when it is selected, so
 * a list of ten stops stays ten quiet lines.
 */
export default function StopRow(props: StopRowProps) {
  const [confirming, setConfirming] = createSignal(false);
  const [choosingDay, setChoosingDay] = createSignal(false);
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;

  const sub = () => {
    const s = props.stop;
    if (s.status === "done") return "Done";
    if (s.status === "skipped") return "Skipped";
    if (s.comeBack) return "skipped last time";
    if (!s.position) return "No position yet, so it is not on the route";
    if (s.doubtful) return "Couldn't check position";
    return undefined;
  };

  const legText = () => {
    const leg = props.leg;
    if (!leg) return undefined;
    if (leg.pending) return "Finding the way…";
    return `${formatTime(leg.seconds, leg.estimate)} · ${formatDistance(leg.meters)}`;
  };

  const remove = () => {
    if (!confirming()) {
      setConfirming(true);
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(() => setConfirming(false), 4000);
      return;
    }
    clearTimeout(confirmTimer);
    setConfirming(false);
    props.onRemove();
  };

  // The handle doubles as the keyboard's way to move a row.
  const onHandleKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    props.onMove(e.key === "ArrowUp" ? -1 : 1);
  };

  return (
    <li
      class={[
        "ld-row",
        {
          "ring-2 ring-primary/50": props.highlight === "added",
          "ring-2 ring-accent/50": props.highlight === "changed",
        },
      ]}
      data-edit-highlight={props.highlight}
      // Only rows that can be dragged count as slots for a drag.
      data-stop-row={props.folded ? undefined : ""}
      data-folded={props.folded ? "" : undefined}
      data-id={props.stop.id}
      data-status={props.stop.status}
      data-selected={props.selected ? "" : undefined}
      data-plain={props.canEdit ? undefined : ""}
    >
      <Show when={!props.folded}>
        <div
          class="ld-leg font-coord"
          data-dashed={props.leg?.dashed ? "" : undefined}
          data-off={props.leg ? undefined : ""}
          aria-hidden={legText() ? undefined : "true"}
        >
          <span class="ld-leg__line" />
          <span style={{ "grid-column": "3", "padding-left": "8px" }}>{legText()}</span>
        </div>
      </Show>

      <Show when={props.canEdit && !props.folded} fallback={<span />}>
        <button
          type="button"
          class="ld-handle ld-focus"
          data-act="grip"
          disabled={!props.canReorder}
          aria-label={`Move ${props.stop.name}. Stop ${props.index + 1} of ${props.count} left. Drag, or press the up and down arrow keys.`}
          onPointerDown={(e) => props.onGrab(e)}
          onKeyDown={onHandleKey}
        >
          <GripVertical class="h-5 w-5" aria-hidden="true" />
        </button>
      </Show>

      <span
        class="ld-badge font-coord"
        data-next={props.next ? "" : undefined}
        data-off={off(props.stop.status) || !props.stop.position ? "" : undefined}
        aria-hidden="true"
      >
        {props.label}
      </span>

      <button
        type="button"
        class="ld-name ld-focus"
        aria-expanded={props.canEdit ? aria(props.selected) : undefined}
        aria-current={props.next ? "step" : undefined}
        onClick={() => props.onSelect()}
      >
        <span class="ld-name__title">
          <span class="sr-only">Stop {props.label}: </span>
          <Show when={props.stop.locked && !props.folded}>
            <Lock class="ld-lock" aria-hidden="true" />
          </Show>
          {props.stop.name}
          <Show when={props.stop.locked && !props.folded}>
            <span class="sr-only">, locked in place</span>
          </Show>
        </span>
        <Show when={sub()}>
          <span class="ld-name__sub">{sub()}</span>
        </Show>
      </button>

      <Show when={props.canEdit} fallback={<span />}>
        <button
          type="button"
          class="ld-icon-btn ld-tick ld-focus"
          aria-pressed={aria(props.stop.status === "done")}
          aria-label={
            props.stop.status === "done"
              ? `${props.stop.name} is done. Mark it not done.`
              : `Mark ${props.stop.name} done`
          }
          onClick={() => props.onMark(props.stop.status === "done" ? "open" : "done")}
        >
          <Check class="h-4 w-4" stroke-width={3} aria-hidden="true" />
        </button>
      </Show>

      <Show when={props.canEdit && props.selected}>
        <div class="ld-extras">
          <Show
            when={props.stop.status === "skipped"}
            fallback={
              <button
                type="button"
                class="ld-chip-btn ld-focus"
                disabled={props.stop.status === "done"}
                onClick={() => props.onMark("skipped")}
              >
                <SkipForward class="h-4 w-4" aria-hidden="true" />
                {props.leftovers ? "Not now" : "Skip"}
              </button>
            }
          >
            <button type="button" class="ld-chip-btn ld-focus" onClick={() => props.onMark("open")}>
              <Undo2 class="h-4 w-4" aria-hidden="true" />
              Bring back
            </button>
          </Show>
          <Show when={!props.folded}>
            <button
              type="button"
              class="ld-chip-btn ld-focus"
              disabled={!props.canReorder || props.index === 0}
              data-act="up"
              aria-label={`Move ${props.stop.name} up`}
              onClick={() => props.onMove(-1)}
            >
              <ArrowUp class="h-4 w-4" aria-hidden="true" />
              Up
            </button>
            <button
              type="button"
              class="ld-chip-btn ld-focus"
              disabled={!props.canReorder || props.index === props.count - 1}
              data-act="down"
              aria-label={`Move ${props.stop.name} down`}
              onClick={() => props.onMove(1)}
            >
              <ArrowDown class="h-4 w-4" aria-hidden="true" />
              Down
            </button>
            {/* One other day is named at once; more are asked for first. */}
            <Show when={props.otherDays.length > 1}>
              <button
                type="button"
                class="ld-chip-btn ld-focus"
                disabled={!props.canReorder}
                data-act="other-day"
                aria-expanded={aria(choosingDay())}
                aria-label={`Move ${props.stop.name} to another day`}
                onClick={() => setChoosingDay((was) => !was)}
              >
                Another day
              </button>
            </Show>
            <Show when={props.otherDays.length === 1 || choosingDay()}>
              <For each={props.otherDays}>
                {(day) => (
                  <button
                    type="button"
                    class="ld-chip-btn ld-focus"
                    disabled={!props.canReorder}
                    data-act="to-day"
                    aria-label={`Move ${props.stop.name} to day ${day.dayNumber}`}
                    onClick={() => props.onMoveToDay(day.id)}
                  >
                    To Day {day.dayNumber}
                  </button>
                )}
              </For>
            </Show>
          </Show>
          <Show when={props.canLock && !props.folded}>
            <button
              type="button"
              class="ld-chip-btn ld-focus"
              data-act="lock"
              aria-pressed={aria(props.stop.locked)}
              onClick={() => props.onLock?.(!props.stop.locked)}
            >
              <Lock class="h-4 w-4" aria-hidden="true" />
              {props.stop.locked ? "Unlock its place" : "Lock its place"}
            </button>
          </Show>
          <Show when={props.canRemove}>
            <button
              type="button"
              class="ld-chip-btn ld-focus"
              data-danger
              disabled={!props.canReorder}
              onClick={remove}
            >
              <Trash2 class="h-4 w-4" aria-hidden="true" />
              {confirming() ? "Remove this stop?" : "Remove"}
            </button>
          </Show>
        </div>
      </Show>
    </li>
  );
}
