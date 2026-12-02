import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { useQueryClient } from "@tanstack/solid-query";
import {
  isTripConflict,
  tripKeys,
  useRestoreTripVersion,
  useTripVersions,
  type TripVersionRow,
} from "~/lib/api/trips";
import { relativeTime } from "~/lib/recents/day-buckets";
import { versionSourceLabel } from "~/lib/trips/version-labels";
import { Button } from "~/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "~/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "~/ui/sheet";

/** The trip's saved versions (the server keeps 50), with restore. Owner-only. */
export default function TripHistorySheet(props: {
  tripId: string;
  version: bigint;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const versions = useTripVersions(
    () => props.tripId,
    () => props.open,
  );
  const restore = useRestoreTripVersion();
  const [pending, setPending] = createSignal<TripVersionRow>();
  const [error, setError] = createSignal("");

  // A fresh open starts clean. The memo is what keeps an unchanged `open`
  // from re-running the effect.
  const isOpen = createMemo(() => props.open);
  createEffect(
    () => isOpen(),
    (opened) => {
      if (opened) {
        setPending(undefined);
        setError("");
      }
    },
  );

  const confirm = async () => {
    const target = pending();
    if (!target) return;
    try {
      // The mutation's success path caches the returned trip under detail().
      await restore.mutate({
        tripId: props.tripId,
        version: target.version,
        baseVersion: props.version,
      });
      void qc.invalidateQueries({ queryKey: tripKeys.versions(props.tripId) });
      setPending(undefined);
      props.onClose();
    } catch (err) {
      setPending(undefined);
      if (isTripConflict(err)) {
        setError("This trip changed. Try again.");
        void qc.invalidateQueries({ queryKey: tripKeys.detail(props.tripId) });
        void qc.invalidateQueries({ queryKey: tripKeys.versions(props.tripId) });
      } else {
        setError("Could not restore this version. Try again.");
      }
    }
  };

  return (
    <>
      <Sheet open={props.open} onOpenChange={(open) => !open && props.onClose()}>
        <SheetContent class="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>History</SheetTitle>
          </SheetHeader>
          <Show when={error()}>
            <p role="alert" class="mt-3 text-sm text-destructive">
              {error()}
            </p>
          </Show>
          <Show when={versions.isError}>
            <p role="alert" class="mt-3 text-sm text-destructive">
              Could not load history.
            </p>
          </Show>
          <ul class="mt-4 divide-y divide-border">
            <For each={versions.data ?? []}>
              {(row) => (
                <li class="flex items-center justify-between gap-3 py-3">
                  <div class="min-w-0">
                    <p class="truncate text-sm font-medium">
                      {row.summary || `Version ${row.version}`}
                    </p>
                    <p class="text-xs text-muted-foreground">
                      {versionSourceLabel(row.source)} · {relativeTime(row.createdAt, new Date())}
                    </p>
                  </div>
                  <Show
                    when={row.version !== props.version}
                    fallback={
                      <span class="text-xs font-medium text-muted-foreground">Current</span>
                    }
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setError("");
                        setPending(row);
                      }}
                    >
                      Restore
                    </Button>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </SheetContent>
      </Sheet>
      <Dialog open={!!pending()} onOpenChange={(open) => !open && setPending(undefined)}>
        <DialogContent class="max-w-md">
          <DialogHeader>
            <DialogTitle>Restore this version? Your current plan stays in history.</DialogTitle>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPending(undefined)}>
              Cancel
            </Button>
            <Button type="button" disabled={restore.isPending} onClick={confirm}>
              Restore
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
