import type { QueryClient, QueryKey } from "@tanstack/solid-query";

/**
 * An optimistic edit of one cached query, with its rollback.
 *
 * solid-query v5 carried the rollback snapshot from `onMutate` to `onError` as
 * the mutation's "context". v6 dropped that: `onMutate` is called but not
 * awaited, its return value is thrown away, and `onError` receives
 * `undefined`. So the snapshot lives here instead, keyed by the `variables` of
 * the `mutate()` call it belongs to. v6 hands that same value to every
 * callback of one call, which is what lets two overlapping mutations (two rows
 * deleted in quick succession) each find their own snapshot.
 *
 * Wire it up as:
 *
 *   const optimistic = optimisticUpdate<string, Page>(queryClient, () => key, removeRow);
 *   useMutation(() => ({
 *     mutationFn,
 *     onMutate: optimistic.apply,
 *     onError: (_error, id) => optimistic.rollback(id),
 *     onSettled: (_data, _error, id) => optimistic.release(id),
 *   }));
 *
 * `apply` must stay synchronous. Because v6 does not wait for `onMutate`,
 * anything after an `await` in it would race the request itself.
 */
export interface OptimisticUpdate<TVariables> {
  /** `onMutate`: remember the cached value, then write the edited one. */
  apply: (variables: TVariables) => void;
  /** `onError`: put back what `apply` replaced. */
  rollback: (variables: TVariables) => void;
  /** `onSettled`: forget the snapshot. Call it on success and failure alike. */
  release: (variables: TVariables) => void;
}

interface Snapshot {
  key: QueryKey;
  previous: unknown;
  /** How many in-flight calls share this entry (same `variables` value). */
  calls: number;
}

export function optimisticUpdate<TVariables, TData>(
  queryClient: QueryClient,
  /** The query to edit. Resolved once per call, in `apply`, and remembered. */
  keyOf: (variables: TVariables) => QueryKey,
  /** The edited value. Returning `undefined` leaves the cache as it is. */
  update: (current: TData | undefined, variables: TVariables) => TData | undefined,
  options: {
    /**
     * Cancel an in-flight fetch of the query first, so its answer cannot land
     * on top of the edit. On by default.
     */
    cancel?: boolean;
  } = {},
): OptimisticUpdate<TVariables> {
  const snapshots = new Map<TVariables, Snapshot>();

  return {
    apply: (variables) => {
      const key = keyOf(variables);
      // Not awaited, and it does not need to be: the cancel reverts the query
      // to its pre-fetch state synchronously. Only the cancelled request's own
      // promise settles later, and it no longer writes to the cache.
      if (options.cancel !== false) void queryClient.cancelQueries({ queryKey: key });

      const current = queryClient.getQueryData<TData>(key);
      const existing = snapshots.get(variables);
      if (existing) {
        // The same variables again while the first call is in flight (a
        // double tap on one row). The first snapshot is the real "before".
        existing.calls++;
      } else {
        snapshots.set(variables, { key, previous: current, calls: 1 });
      }
      queryClient.setQueryData<TData>(key, update(current, variables));
    },

    rollback: (variables) => {
      const snapshot = snapshots.get(variables);
      // Nothing was cached before the edit: there is nothing to restore, and
      // the refetch that follows a failure fills it in.
      if (snapshot?.previous === undefined) return;
      queryClient.setQueryData(snapshot.key, snapshot.previous);
    },

    release: (variables) => {
      const snapshot = snapshots.get(variables);
      if (snapshot && --snapshot.calls <= 0) snapshots.delete(variables);
    },
  };
}
