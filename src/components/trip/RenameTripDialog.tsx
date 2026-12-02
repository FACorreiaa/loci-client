import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import { isTripConflict, tripKeys, useRenameTrip, type Trip } from "~/lib/api/trips";
import { Button } from "~/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "~/ui/dialog";
import { TextField, TextFieldRoot } from "~/ui/textfield";
import { Label } from "~/ui/label";

const MAX_TITLE = 120;

export default function RenameTripDialog(props: {
  trip: Trip;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const rename = useRenameTrip();
  const [title, setTitle] = createSignal("");
  const [error, setError] = createSignal("");

  // Reopening (or a different trip) starts from that trip's current title.
  // Only `open` and the trip id restart the form: a refetch after a conflict
  // changes `props.trip` and must not wipe what the user typed. The memo
  // compares by id, so a new title alone does not re-run the effect.
  const opened = createMemo(
    () => (props.open ? { id: props.trip.id, title: props.trip.title } : undefined),
    { equals: (a, b) => a?.id === b?.id },
  );
  createEffect(
    () => opened(),
    (current) => {
      if (!current) return;
      setTitle(current.title);
      setError("");
    },
  );

  const submit = async (e: Event) => {
    e.preventDefault();
    const next = title().trim();
    if (!next) {
      setError("Enter a title.");
      return;
    }
    if (next.length > MAX_TITLE) {
      setError(`Use ${MAX_TITLE} characters or fewer.`);
      return;
    }
    try {
      await rename.mutate({
        tripId: props.trip.id,
        title: next,
        baseVersion: props.trip.version,
      });
      // The row shows the list's copy of the trip, not the detail's.
      void qc.invalidateQueries({ queryKey: tripKeys.list() });
      props.onClose();
    } catch (err) {
      if (isTripConflict(err)) {
        setError("This trip changed. Try again.");
        void qc.invalidateQueries({ queryKey: tripKeys.list() });
        void qc.invalidateQueries({ queryKey: tripKeys.detail(props.trip.id) });
      } else {
        setError("Could not rename the trip. Try again.");
      }
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>Rename trip</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} class="space-y-4">
          <TextFieldRoot validationState={error() ? "invalid" : "valid"}>
            <Label for="rename-trip-title" class="mb-2 block">
              Title
            </Label>
            <TextField
              id="rename-trip-title"
              value={title()}
              onInput={(e) => {
                setTitle(e.currentTarget.value);
                setError("");
              }}
            />
            <Show when={error()}>
              <p role="alert" class="mt-1 text-sm text-destructive">
                {error()}
              </p>
            </Show>
          </TextFieldRoot>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={rename.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
