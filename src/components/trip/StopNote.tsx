import { createEffect, createSignal, Show, untrack } from "solid-js";

export const MAX_STOP_NOTE = 2000;

export interface StopNoteProps {
  /** The saved note. Empty and undefined mean the same: no note. */
  note?: string;
  /** The owner on a tracking server may write; everyone else only reads. */
  editable: boolean;
  /**
   * Called with the trimmed text on blur, only when it differs from what the
   * field held at focus. Answering `false` (or rejecting) marks the save as
   * failed: the text stays in the field and blurring again retries it.
   */
  onCommit: (note: string) => void | boolean | Promise<void | boolean>;
  /** The note was saved, so the field can close. A blur that changed nothing leaves it open. */
  onDone?: () => void;
}

/**
 * The traveller's own note on a stop. Saved on blur, never per keystroke: each
 * save is one of the 50 history snapshots the server keeps for the trip.
 *
 * The baseline is what the saved note was when the field took focus (or what
 * this field last saved successfully), never a live prop, so a parent that
 * re-renders mid-typing cannot make unsaved text look unchanged.
 */
export default function StopNote(props: StopNoteProps) {
  const saved = () => (props.note ?? "").trim();
  // A seed value, read once on purpose (hence `untrack`): the effect below
  // decides when a new saved note may replace the field.
  const [draft, setDraft] = createSignal(untrack(() => props.note ?? ""));
  let focused = false;
  let failed = false;
  let baseline = "";
  let committed: string | undefined;
  let sending: string | undefined;

  // A new saved note (a refetch, another device) replaces the field unless the
  // user is typing or has an unsaved draft to re-apply.
  createEffect(
    () => props.note,
    (note) => {
      committed = undefined;
      if (!focused && !failed) setDraft(note ?? "");
    },
    { defer: true },
  );

  // The field takes focus each time it opens. The textarea exists only while
  // editable, so its ref has been set by the time this applies.
  let field: HTMLTextAreaElement | undefined;
  createEffect(
    () => props.editable,
    (editable) => {
      // After the opening menu has finished closing and handing focus around.
      const t = editable ? setTimeout(() => field?.focus(), 0) : undefined;
      return () => clearTimeout(t);
    },
  );

  const onFocusIn = () => {
    focused = true;
    baseline = committed ?? saved();
  };

  const onFocusOut = async () => {
    // A blur with no focus before it is the menu closing, not the user leaving.
    if (!focused) return;
    focused = false;
    // The field's own text: a blur can arrive in the same turn as the last
    // keystroke, before the draft signal has caught up with it.
    const text = (field?.value ?? draft()).trim();
    if (text === baseline || sending === text) {
      failed = false;
      return;
    }
    sending = text;
    let ok = true;
    try {
      ok = (await props.onCommit(text)) !== false;
    } catch {
      ok = false;
    } finally {
      sending = undefined;
    }
    failed = !ok;
    if (ok) {
      committed = text;
      baseline = text;
      props.onDone?.();
    }
  };

  return (
    <Show
      when={props.editable}
      fallback={
        <Show when={saved()}>
          <p class="mt-1.5 whitespace-pre-wrap break-words text-sm text-foreground">
            <span class="font-medium text-primary">Your note: </span>
            {saved()}
          </p>
        </Show>
      }
    >
      <div class="mt-1.5">
        <textarea
          ref={(el) => {
            field = el;
          }}
          class="flex min-h-[4.5rem] w-full resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Your note"
          placeholder="Your note about this stop"
          maxlength={MAX_STOP_NOTE}
          value={draft()}
          onFocusIn={onFocusIn}
          onInput={(e) => {
            const value = e.currentTarget.value.slice(0, MAX_STOP_NOTE);
            if (value !== e.currentTarget.value) e.currentTarget.value = value;
            setDraft(value);
          }}
          onFocusOut={() => void onFocusOut()}
        />
        <p class="font-coord mt-1 text-right text-[11px] tabular-nums text-muted-foreground">
          {draft().length} / {MAX_STOP_NOTE}
        </p>
      </div>
    </Show>
  );
}
