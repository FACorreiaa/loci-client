import { createMemo, createSignal, Show } from "solid-js";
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
  /** The trip changed under the rename, so the page can say so. */
  onConflict?: () => void;
}) {
  const qc = useQueryClient();
  const rename = useRenameTrip();
  // Reopening (or a different trip) starts from that trip's current title.
  // Only `open` and the trip id restart the form: a refetch after a conflict
  // changes `props.trip` and must not wipe what the user typed. The memo
  // compares by id, so a new title alone does not restart it.
  const opened = createMemo(
    () => (props.open ? { id: props.trip.id, title: props.trip.title } : undefined),
    { equals: (a, b) => a?.id === b?.id },
  );
  // Writable derived state: each restart reseeds them, typing writes in between.
  const [title, setTitle] = createSignal(() => opened()?.title ?? "");
  const [error, setError] = createSignal(() => {
    opened();
    return "";
  });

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
    // A list row (My trips, Saved) is the list's copy, and editor edits move
    // only the detail's: send whichever version is newer.
    const cached = qc.getQueryData<Trip>(tripKeys.detail(props.trip.id));
    const baseVersion =
      cached && cached.version > props.trip.version ? cached.version : props.trip.version;
    try {
      await rename.mutate({ tripId: props.trip.id, title: next, baseVersion });
      // The row shows the list's copy of the trip, not the detail's.
      void qc.invalidateQueries({ queryKey: tripKeys.list() });
      props.onClose();
    } catch (err) {
      if (isTripConflict(err)) {
        setError("This trip changed. Try again.");
        props.onConflict?.();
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
          {/* Controlled on the root: Kobalte 2's input takes its value from the
              root, so a value given to the input itself never reaches it. */}
          <TextFieldRoot
            validationState={error() ? "invalid" : "valid"}
            value={title()}
            onChange={(next) => {
              setTitle(next);
              setError("");
            }}
          >
            <Label for="rename-trip-title" class="mb-2 block">
              Title
            </Label>
            <TextField id="rename-trip-title" />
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
