import { createSignal, For, Show } from "solid-js";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MoreHorizontal,
  NotebookPen,
  Replace as ReplaceIcon,
  Star,
  Trash2,
  Check,
  Undo2,
  SkipForward,
} from "~/ui/icons";
import { cn } from "~/cn";
import { Badge } from "~/ui/badge";
import { Button, buttonVariants } from "~/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "~/ui/dropdown-menu";
import WhyThisStop from "~/components/poi/WhyThisStop";
import StopNote from "~/components/trip/StopNote";
import { CheckStamp } from "~/components/itinerary/LazyCheck";
import { formatDuration, hhmmToMinutes, minutesToHHMM } from "~/lib/trip-format";
import type { TripStop } from "~/lib/api/trips";
import type { StopMark } from "~/lib/api/gamification";
import type { RecommendationEventName } from "~/lib/api/recommendations";
import type { JSX } from "@solidjs/web";

const RATINGS = [1, 2, 3, 4, 5];

export interface TripStopRowProps {
  stop: TripStop;
  /** Walked or skipped; apart from the stop, so a tick does not redraw the row. */
  mark?: StopMark;
  /** "Been here · Mar 2026": the owner saw this open stop on another trip. */
  seenBefore?: string;
  /** Done, ticked from another trip rather than walked here. */
  fromHistory?: boolean;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  /** Read mode renders a timeline entry; edit mode swaps in the controls. */
  editing: boolean;
  /** The day's colour from the map day scale, so list and map agree. */
  dotColor: string;
  replacing: boolean;
  removeConfirming: boolean;
  onMove: (dir: -1 | 1) => void;
  onRename: (name: string) => void;
  onRetime: (startMinute?: number, durationMinutes?: number) => void;
  /** A fix or an edit just added or changed this stop. */
  highlight?: "added" | "changed";
  onToggleReplace: () => void;
  /** Called for both steps of the remove confirmation. */
  onRemove: () => void;
  onCancelRemove: () => void;
  onOutcome: (eventType: RecommendationEventName, rating?: number) => void;
  /** The replace PlacePicker, rendered when `replacing`. */
  children?: JSX.Element;
  /**
   * Walked / skipped, for the trip's owner in read mode. Without it the rail
   * dot is decoration and the stop cannot be marked (shared trips, editing).
   */
  onMark?: (mark: StopMark) => void;
  /**
   * How the viewer changes the trip: the owner edits it directly, a
   * co-planner's moves, swaps and removals become suggestions for the owner,
   * and a viewer only reads. Renaming and retiming stay the owner's.
   */
  changes?: "direct" | "suggest" | "none";
  /** The day's ISO date, so a stamp can name the weekday a place is shut on. */
  dayDate?: string;
  /**
   * Saves the traveller's note. Given only to the owner on a server with trip
   * tracking; without it the note is shown read-only and the menu has no note item.
   */
  onSetNote?: (note: string) => void | boolean | Promise<void | boolean>;
  /**
   * Whether the note editor is open, and its unsaved text. Held by the page:
   * a conflict refetch rebuilds this row, and the page outlives that.
   */
  noting?: boolean;
  onNotingChange?: (open: boolean) => void;
  noteDraft?: string;
  onNoteDraft?: (text: string) => void;
}

const timeInputClass =
  "h-9 rounded-lg border border-input bg-background px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * One stop on the day's timeline.
 *
 * Read mode is the default and carries no form chrome at all — start time on
 * the rail, name as a heading, duration as a chip. Every secondary action
 * lives behind one overflow menu so a stop reads as a place rather than as a
 * row of inputs.
 */
export default function TripStopRow(props: TripStopRowProps) {
  const duration = () => formatDuration(props.stop.durationMinutes);
  const startLabel = () => minutesToHHMM(props.stop.startMinute);
  const mark = () => props.mark ?? "open";
  const markable = () => !!props.onMark && !props.editing;
  const beenHere = () => (mark() === "done" ? undefined : props.seenBefore);
  const changes = () => props.changes ?? "direct";
  const suggesting = () => changes() === "suggest";
  const [localNoting, setLocalNoting] = createSignal(false);
  const noting = () => props.noting ?? localNoting();
  const setNoting = (open: boolean) => {
    setLocalNoting(open);
    props.onNotingChange?.(open);
  };
  // Opening the note takes focus; the menu must not pull it back on close.
  let noteRequested = false;

  const noteBlock = () => (
    <StopNote
      note={props.stop.userNote}
      editable={!!props.onSetNote && noting()}
      onCommit={(note) => props.onSetNote?.(note)}
      onDone={() => setNoting(false)}
      draft={props.noteDraft}
      onDraftChange={props.onNoteDraft}
      own={changes() === "direct"}
    />
  );

  const overflowMenu = () => (
    <DropdownMenu placement="bottom-end">
      <DropdownMenuTrigger
        class={cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "shrink-0 text-muted-foreground hover:text-foreground",
        )}
        aria-label={`Actions for ${props.stop.name}`}
      >
        <MoreHorizontal class="h-4 w-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        class="w-52"
        onCloseAutoFocus={(e: Event) => {
          if (noteRequested) e.preventDefault();
          noteRequested = false;
        }}
      >
        <Show when={markable()}>
          <Show
            when={mark() === "open"}
            fallback={
              <DropdownMenuItem onSelect={() => props.onMark?.("open")}>
                <Undo2 class="mr-2 h-4 w-4" aria-hidden="true" />
                {mark() === "done" ? "Not walked yet" : "Don't skip"}
              </DropdownMenuItem>
            }
          >
            <DropdownMenuItem onSelect={() => props.onMark?.("done")}>
              <Check class="mr-2 h-4 w-4" aria-hidden="true" />
              Walked it
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => props.onMark?.("skipped")}>
              <SkipForward class="mr-2 h-4 w-4" aria-hidden="true" />
              Skip this stop
            </DropdownMenuItem>
          </Show>
          <DropdownMenuSeparator />
        </Show>
        <Show when={props.onSetNote}>
          <DropdownMenuItem
            onSelect={() => {
              noteRequested = true;
              setNoting(true);
            }}
          >
            <NotebookPen class="mr-2 h-4 w-4" aria-hidden="true" />
            {props.stop.userNote ? "Edit note" : "Add note"}
          </DropdownMenuItem>
        </Show>
        <Show when={changes() !== "none"}>
          <DropdownMenuItem onSelect={() => props.onToggleReplace()}>
            <ReplaceIcon class="mr-2 h-4 w-4" aria-hidden="true" />
            {props.replacing ? "Close search" : suggesting() ? "Suggest a swap" : "Replace stop"}
          </DropdownMenuItem>
        </Show>

        <Show when={props.stop.bookingUrl}>
          <DropdownMenuItem
            onSelect={() => {
              props.onOutcome("RECOMMENDATION_EVENT_TYPE_BOOKING_OPENED");
              window.open(props.stop.bookingUrl, "_blank", "noopener,noreferrer");
            }}
          >
            <ExternalLink class="mr-2 h-4 w-4" aria-hidden="true" />
            Open booking
          </DropdownMenuItem>
        </Show>

        <Show when={props.stop.recommendationTrace}>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => props.onOutcome("RECOMMENDATION_EVENT_TYPE_KEPT_IN_TRIP")}
          >
            <Check class="mr-2 h-4 w-4" aria-hidden="true" />
            Keep this stop
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => props.onOutcome("RECOMMENDATION_EVENT_TYPE_VISIT_CONFIRMED")}
          >
            <Check class="mr-2 h-4 w-4" aria-hidden="true" />
            Mark visited
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Star class="mr-2 h-4 w-4" aria-hidden="true" />
              Rate this stop
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <For each={RATINGS}>
                {(rating) => (
                  <DropdownMenuItem
                    onSelect={() => props.onOutcome("RECOMMENDATION_EVENT_TYPE_RATED", rating)}
                  >
                    {rating} / 5
                  </DropdownMenuItem>
                )}
              </For>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </Show>

        <Show when={changes() !== "none"}>
          <DropdownMenuSeparator />
          <DropdownMenuItem class="text-destructive" onSelect={() => props.onRemove()}>
            <Trash2 class="mr-2 h-4 w-4" aria-hidden="true" />
            {suggesting() ? "Suggest removing" : "Remove"}
          </DropdownMenuItem>
        </Show>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <li
      data-stop-id={props.stop.id}
      data-edit-highlight={props.highlight}
      class={[
        "motion-enter group grid grid-cols-[2.75rem_1fr] gap-x-1 sm:grid-cols-[3.75rem_1fr] sm:gap-x-2",
        {
          "rounded-lg ring-2 ring-primary/50": props.highlight === "added",
          "rounded-lg ring-2 ring-accent/50": props.highlight === "changed",
        },
      ]}
    >
      {/* Rail gutter: the clock in read mode, the stop's position in edit mode. */}
      <div class="pt-2 text-right">
        <span class="font-coord text-[11px] tabular-nums text-muted-foreground sm:text-xs">
          <Show when={!props.editing} fallback={String(props.index + 1).padStart(2, "0")}>
            {startLabel() || "—"}
          </Show>
        </span>
      </div>

      {/* Rail line + dot, then the stop itself. */}
      <div class="relative border-l border-border pb-4 pl-4 sm:pl-5">
        <Show
          when={markable()}
          fallback={
            <span
              class="absolute left-0 top-[0.85rem] h-2.5 w-2.5 -translate-x-1/2 rounded-full ring-2 ring-background"
              style={{ "background-color": props.dotColor }}
              aria-hidden="true"
            />
          }
        >
          {/* The dot is the tick: one tap marks the stop walked, another reopens it. */}
          <button
            type="button"
            class="absolute left-0 top-[0.35rem] grid h-6 w-6 -translate-x-1/2 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={
              mark() === "done"
                ? `${props.stop.name}: walked. Mark not walked`
                : `Mark ${props.stop.name} walked`
            }
            aria-pressed={mark() === "done" ? "true" : "false"}
            onClick={() => props.onMark?.(mark() === "done" ? "open" : "done")}
          >
            <Show
              when={mark() === "done"}
              fallback={
                <span
                  class={cn(
                    "h-2.5 w-2.5 rounded-full ring-2 ring-background transition-transform group-hover:scale-125",
                    mark() === "skipped" && "opacity-40",
                  )}
                  style={{ "background-color": props.dotColor }}
                />
              }
            >
              <span class="grid h-[1.125rem] w-[1.125rem] place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-background">
                <Check class="h-3 w-3" stroke-width={3} aria-hidden="true" />
              </span>
            </Show>
          </button>
        </Show>

        <Show
          when={props.editing}
          fallback={
            <div class="flex items-start gap-2">
              <div class="min-w-0 flex-1">
                <h3
                  class={cn(
                    "text-base font-medium leading-snug text-foreground",
                    mark() === "skipped" && "text-muted-foreground line-through decoration-1",
                  )}
                >
                  {props.stop.name}
                </h3>
                <Show when={(markable() && mark() !== "open") || beenHere()}>
                  <p class="font-coord mt-0.5 text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                    <Show when={markable() && mark() !== "open"}>
                      {mark() === "done"
                        ? props.fromHistory
                          ? "Seen before"
                          : "Walked"
                        : "Skipped"}
                    </Show>
                    <Show when={beenHere()}>
                      <span class={markable() && mark() !== "open" ? "ml-2" : undefined}>
                        {beenHere()}
                      </span>
                    </Show>
                  </p>
                </Show>
                <Show when={props.stop.check}>
                  {(check) => <CheckStamp check={check()} dayDate={props.dayDate} />}
                </Show>
                <WhyThisStop reason={props.stop.notes} />
                {noteBlock()}
              </div>
              <Show when={duration()}>
                <Badge variant="secondary" class="mt-0.5 shrink-0 font-coord tabular-nums">
                  {duration()}
                </Badge>
              </Show>
              <div class="opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                {overflowMenu()}
              </div>
            </div>
          }
        >
          <div class="flex flex-wrap items-center gap-2">
            <div class="flex shrink-0 flex-col">
              <Button
                variant="ghost"
                size="icon"
                class="h-5 w-7 text-muted-foreground"
                disabled={props.isFirst}
                onClick={() => props.onMove(-1)}
                aria-label={`Move ${props.stop.name} up`}
              >
                <ChevronUp class="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                class="h-5 w-7 text-muted-foreground"
                disabled={props.isLast}
                onClick={() => props.onMove(1)}
                aria-label={`Move ${props.stop.name} down`}
              >
                <ChevronDown class="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            <Show
              when={!suggesting()}
              fallback={
                <span class="min-w-0 flex-1 basis-48 truncate text-sm font-medium">
                  {props.stop.name}
                </span>
              }
            >
              <input
                class="h-9 min-w-0 flex-1 basis-48 rounded-lg border border-input bg-background px-3 text-sm font-medium shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={props.stop.name}
                aria-label="Stop name"
                onChange={(e) => props.onRename(e.currentTarget.value)}
              />
            </Show>

            <Show when={!suggesting()}>
              <input
                type="time"
                class={timeInputClass}
                aria-label={`Start time for ${props.stop.name}`}
                value={startLabel()}
                onChange={(e) =>
                  props.onRetime(hhmmToMinutes(e.currentTarget.value), props.stop.durationMinutes)
                }
              />

              <div class="flex items-center gap-1.5">
                <input
                  type="number"
                  min="0"
                  step="15"
                  class={`${timeInputClass} w-20 tabular-nums`}
                  aria-label={`Duration in minutes for ${props.stop.name}`}
                  value={props.stop.durationMinutes ?? ""}
                  onChange={(e) =>
                    props.onRetime(
                      props.stop.startMinute,
                      e.currentTarget.value ? Number(e.currentTarget.value) : 0,
                    )
                  }
                />
                <span class="font-coord text-[11px] uppercase tracking-wide text-muted-foreground">
                  min
                </span>
              </div>
            </Show>

            {overflowMenu()}
          </div>

          <WhyThisStop reason={props.stop.notes} />
          {noteBlock()}
        </Show>

        {/* Remove is a two-step confirmation: the menu arms it, this bar commits. */}
        <Show when={props.removeConfirming}>
          <div class="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
            <span class="text-destructive">
              {suggesting() ? "Suggest removing this stop?" : "Remove this stop?"}
            </span>
            <div class="ml-auto flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => props.onCancelRemove()}>
                Cancel
              </Button>
              <Button variant="destructive" size="sm" onClick={() => props.onRemove()}>
                {suggesting() ? "Suggest" : "Remove"}
              </Button>
            </div>
          </div>
        </Show>

        <Show when={props.replacing}>
          <div class="mt-3">{props.children}</div>
        </Show>
      </div>
    </li>
  );
}
