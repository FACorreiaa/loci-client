// "Fix my day": four chips, the closed-stop picker, and every inline state the
// run can end in. The host holds the controller (`useFixDay`) and mounts this
// only when `fixChipsFor` gives a role; nothing here logs.
import { useQueryClient } from "@tanstack/solid-query";
import { createEffect, createMemo, createUniqueId, For, Show, type Component } from "solid-js";
import type { JSX } from "@solidjs/web";
import { useUserLocationIfAny } from "~/contexts/LocationContext";
import { capture } from "~/lib/analytics";
import { noteFixMyDayOff, useFixMyDay } from "~/lib/api/entitlements";
import { fixDayApi, type FixChip } from "~/lib/api/fix-day";
import { proposalKeys, proposeTripChange } from "~/lib/api/trip-proposals";
import { fetchTrip, rememberTrip, type Trip } from "~/lib/api/trips";
import { FIX_COPY } from "~/lib/fixday/copy";
import type { FixRole } from "~/lib/fixday/eligible";
import { browserTapDeps, tapPosition } from "~/lib/liveday/tap-position";
import { applyTripEdit, undoStatus, undoTripEdit } from "~/lib/trips/apply-trip-edit";
import type { TripEditView } from "~/lib/trips/trip-edit";
import { X } from "~/ui/icons";
import { createFixDay, type FixDayDeps } from "./fix-day-controller";

export type FixDayController = ReturnType<typeof createFixDay>;

export interface UseFixDayInput {
  trip: () => Trip;
  dayId: () => string;
  /** The role on the day the chips are drawn under; undefined means no run. */
  role: () => FixRole | undefined;
  online: () => boolean;
  flush?: () => Promise<void>;
  dropTicks?: (stopIds: string[]) => void;
  onTrip?: (trip: Trip) => void;
  deps?: Partial<FixDayDeps>;
}

/** createFixDay with the app's defaults. Call it where the host is stable. */
export function useFixDay(input: UseFixDayInput): FixDayController {
  // Contexts are read here, at setup: a tap runs with no owner to read them from.
  const qc = useQueryClient();
  const liveFix = useUserLocationIfAny()?.liveFix ?? (() => null);
  const deps: FixDayDeps = {
    fixDay: input.deps?.fixDay ?? ((i) => fixDayApi.fixDay(i)),
    fetchTrip:
      input.deps?.fetchTrip ?? (async (id: string) => rememberTrip(qc, await fetchTrip(id))),
    propose:
      input.deps?.propose ??
      (async (i) => {
        const proposal = await proposeTripChange(i);
        void qc.invalidateQueries({ queryKey: proposalKeys.forTrip(i.tripId) });
        return proposal;
      }),
  };
  return createFixDay({
    trip: input.trip,
    dayId: input.dayId,
    role: input.role,
    online: input.online,
    deps: () => deps,
    position: () => tapPosition(browserTapDeps(liveFix)),
    flush: input.flush,
    dropTicks: input.dropTicks,
    apply: (view) => applyTripEdit(qc, view, { onTrip: input.onTrip }),
    switchedOff: (err) => noteFixMyDayOff(qc, err),
    track: capture,
  });
}

export interface FixChipsProps {
  fix: FixDayController;
  role: FixRole;
  online: boolean;
  preset?: { chip: FixChip; stopId?: string };
  /**
   * The section's own classes, in place of the default top margin. A host's
   * spacing or border goes here, never on a wrapper: with the switch off the
   * section is not drawn at all, and a wrapper would be left empty.
   */
  class?: string;
}

const CHIPS: FixChip[] = ["running_late", "raining", "closed", "cut_one"];

const focus =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const chipClass = `inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${focus}`;
const chipOff = "border-border bg-card text-foreground hover:bg-muted/60";
const chipOn = "border-primary bg-primary text-primary-foreground";
const primaryButton = `inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-50 ${focus}`;
const secondaryButton = `inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-medium text-foreground hover:bg-muted/60 disabled:opacity-50 ${focus}`;
const note = "text-sm text-muted-foreground";

const CloseButton: Component<{ onClick: () => void }> = (props) => (
  <button
    type="button"
    aria-label={FIX_COPY.dismiss}
    onClick={() => props.onClick()}
    class={`-mr-2 -mt-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/60 hover:text-foreground ${focus}`}
  >
    <X class="h-4 w-4" aria-hidden="true" />
  </button>
);

const ResultRow: Component<{ view: TripEditView; onDismiss: () => void }> = (props) => {
  const qc = useQueryClient();
  const status = () => undoStatus(props.view);
  const settled = () => status() === "undone" || status() === "stale";
  return (
    <div data-testid="fix-result" class="loci-card mt-3 flex items-start gap-3 p-4">
      <div class="min-w-0 flex-1">
        <p class="text-[15px] font-semibold leading-snug">{props.view.summary}</p>
        {/* A fix whose every change is of a kind this client does not know has
            an empty list: the summary says it all. */}
        <Show when={props.view.changes.length > 0}>
          <ul class="mt-2 space-y-1.5 text-sm">
            <For each={props.view.changes}>
              {(c) => (
                <li class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span>{c.why}</span>
                  <Show when={c.hoursUnverified}>
                    <span class="font-coord rounded-md border border-border px-1.5 py-0.5 text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
                      {FIX_COPY.hoursUnverified}
                    </span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <Show when={status() === "undone"}>
          <p class="mt-2 text-sm" role="status">
            {FIX_COPY.undone}
          </p>
        </Show>
        <Show when={status() === "stale"}>
          <p class="mt-2 text-sm" role="status">
            {FIX_COPY.undoStaleFix}
          </p>
        </Show>
        <Show when={props.view.canUndo && !settled()}>
          <div class="mt-3">
            <button
              type="button"
              data-testid="fix-undo"
              disabled={status() === "undoing"}
              onClick={() => void undoTripEdit(qc, props.view)}
              class={secondaryButton}
            >
              {FIX_COPY.undo}
            </button>
          </div>
        </Show>
      </div>
      <CloseButton onClick={props.onDismiss} />
    </div>
  );
};

/** The chips for today's day, for the owner ("Fix my day") or a co-planner ("Suggest a fix"). */
export default function FixChips(props: FixChipsProps): JSX.Element {
  const on = useFixMyDay();
  const radioName = createUniqueId();

  const phase = () => props.fix.phase();
  const picking = () => {
    const p = phase();
    return p.kind === "picking" ? p : undefined;
  };
  const done = () => {
    const p = phase();
    return p.kind === "done" ? p : undefined;
  };
  const said = () => {
    const p = phase();
    return p.kind === "said" ? p : undefined;
  };
  const label = () => (props.role === "owner" ? FIX_COPY.section : FIX_COPY.suggest);
  const disabled = () => !props.online || props.fix.busy();

  // Once per value: effects never compare, so the memo's `===` on the key does.
  const presetKey = createMemo(() =>
    props.preset ? `${props.preset.chip}|${props.preset.stopId ?? ""}` : "",
  );
  createEffect(
    () => ({ key: presetKey(), fix: props.fix }),
    ({ key, fix }) => {
      if (!key) return;
      const [chip, stopId] = key.split("|");
      fix.preset(chip as FixChip, stopId || undefined);
    },
  );

  return (
    // Switched off: nothing, except a message already showing (so "Fix my day
    // isn't available right now." stays after an Unimplemented) and a result
    // row whose Undo still works.
    <Show when={on() || said() || done()}>
      <section data-testid="fix-chips" aria-label={label()} class={props.class ?? "mt-4"}>
        <Show when={on()}>
          <p class="font-coord mb-2 text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            {label()}
          </p>
          <div class="flex flex-wrap gap-2">
            <For each={CHIPS}>
              {(c) => (
                <button
                  type="button"
                  data-testid={`fix-chip-${c}`}
                  aria-pressed={props.fix.chosen() === c ? "true" : "false"}
                  disabled={disabled()}
                  onClick={() => props.fix.tap(c)}
                  class={`${chipClass} ${props.fix.chosen() === c ? chipOn : chipOff}`}
                >
                  {FIX_COPY.chips[c]}
                </button>
              )}
            </For>
          </div>
          <Show when={!props.online}>
            <p class={`mt-2 ${note}`}>{FIX_COPY.offline}</p>
          </Show>
        </Show>

        <div aria-live="polite" class={note}>
          <Show when={phase().kind === "working"}>
            <p class="mt-2">{FIX_COPY.working}</p>
          </Show>
        </div>

        <Show when={on() && props.fix.openStops().length > 0 && picking() !== undefined}>
          <div data-testid="fix-picker" class="loci-card mt-3 p-4">
            <div class="flex items-start gap-3">
              <p id={`${radioName}-title`} class="min-w-0 flex-1 text-[15px] font-semibold">
                {FIX_COPY.pickerTitle}
              </p>
              <CloseButton onClick={() => props.fix.cancel()} />
            </div>
            <div role="radiogroup" aria-labelledby={`${radioName}-title`} class="mt-1">
              <For each={props.fix.openStops()}>
                {(s) => (
                  <label class="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                    <input
                      type="radio"
                      name={radioName}
                      value={s.id}
                      checked={props.fix.pickedStop() === s.id}
                      onChange={() => props.fix.pick(s.id)}
                      class={`h-4 w-4 accent-[hsl(var(--primary))] ${focus}`}
                    />
                    <span class="min-w-0 truncate">{s.name}</span>
                  </label>
                )}
              </For>
            </div>
            <div class="mt-3">
              <button
                type="button"
                disabled={disabled()}
                onClick={() => props.fix.confirm()}
                class={primaryButton}
              >
                {FIX_COPY.pickerConfirm}
              </button>
            </div>
          </div>
        </Show>

        <Show when={done()}>
          {(d) => <ResultRow view={d().view} onDismiss={() => props.fix.dismiss()} />}
        </Show>

        <Show when={said()}>
          {(s) => (
            <div
              data-testid="fix-said"
              role="status"
              class="loci-card mt-3 flex items-start gap-3 p-4"
            >
              <div class="min-w-0 flex-1">
                <p class="text-sm">{s().text}</p>
                <Show when={s().plans}>
                  <a href="/pricing" data-testid="fix-plans" class={`mt-3 ${secondaryButton}`}>
                    {FIX_COPY.plans}
                  </a>
                </Show>
              </div>
              <CloseButton onClick={() => props.fix.dismiss()} />
            </div>
          )}
        </Show>
      </section>
    </Show>
  );
}
