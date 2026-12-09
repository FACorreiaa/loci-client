import { createMemo, createSignal, Errored, Loading, untrack, type Component } from "solid-js";
import type { JSX } from "@solidjs/web";
import { AlertTriangle } from "~/ui/icons";
import { Alert, AlertTitle } from "~/ui/alert";
import { Button } from "~/ui/button";
import { isChunkLoadFailure, lazyChunk } from "~/lib/lazyChunk";

/**
 * Says that a part did not arrive, for `failed` below. Any other error is a
 * fault inside the part, and goes on to the page's own boundary.
 */
export function PartMissing(props: { error: unknown; title: string; onRetry: () => void }) {
  // Once: an error that is passed on is thrown as this is drawn.
  const error = untrack(() => props.error);
  if (!isChunkLoadFailure(error)) throw error;
  return (
    <Alert variant="destructive" class="flex flex-wrap items-center gap-3">
      <AlertTriangle class="h-4 w-4" aria-hidden="true" />
      <AlertTitle class="mr-auto">{props.title}</AlertTitle>
      <Button size="sm" variant="outline" onClick={() => props.onRetry()}>
        Try again
      </Button>
    </Alert>
  );
}

/**
 * A part of a page that is its own download, whether or not it arrives.
 *
 * When the download fails (no connection, or a deploy took the file away) the
 * failure stays in this part: the rest of the page goes on working, and
 * `retry` asks for the code once more. Each try is a new `lazy`, because one
 * that has failed stays failed.
 */
// The constraint mirrors solid-js `lazy`: narrowing it would reject components
// this is meant to load.
// oxlint-disable-next-line @typescript-eslint/no-explicit-any
export default function LazyPart<T extends Component<any>>(props: {
  load: () => Promise<{ default: T }>;
  loading: JSX.Element;
  /** Drawn instead of the part. May throw what it is given, to pass it on. */
  failed: (error: unknown, retry: () => void) => JSX.Element;
  children: (Part: T) => JSX.Element;
}): JSX.Element {
  const [attempt, setAttempt] = createSignal(0);
  const Part = createMemo(() => {
    attempt();
    return lazyChunk(props.load);
  });
  return (
    // A new attempt is a new `lazy` in the place that failed, and the boundary
    // clears by itself when that place is drawn again.
    <Errored fallback={(error) => props.failed(error(), () => setAttempt((n) => n + 1))}>
      <Loading fallback={props.loading}>{props.children(Part())}</Loading>
    </Errored>
  );
}
