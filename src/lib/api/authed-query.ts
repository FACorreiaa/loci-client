import {
  InfiniteQueryObserver,
  QueryObserver,
  keepPreviousData,
  useQueryClient,
  type DefaultError,
  type InfiniteData,
  type InfiniteQueryObserverResult,
  type QueryClient,
  type QueryKey,
  type QueryObserverResult,
  type QueryOptions,
  type UseInfiniteQueryOptions,
} from "@tanstack/solid-query";
import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from "solid-js";

/**
 * The app's query hooks: solid-query v5's result shape on top of the v6 cache.
 *
 * solid-query v6 turned `query.data` into an async read. It suspends to the
 * nearest `<Loading>` while the query is pending, parks forever while it is
 * disabled, and throws to the nearest `<Errored>` on an error with nothing
 * cached. It also runs every mutation inside a Solid `action`, which holds
 * ordinary writes made in `onMutate` until the mutation settles, so an
 * optimistic `setQueryData` would not show until the server had answered.
 *
 * The call sites in this app were written against v5, where a query is a plain
 * object: `data` is `undefined` until there is some, and `isPending`/`isError`
 * say why. These hooks keep that contract. They do not go through v6's
 * `useQuery` at all. They drive query-core's own `QueryObserver` (the engine
 * under every TanStack adapter, and the one v5 used) and mirror its result
 * into signals, the way the React adapter does:
 *
 *  - the result is derived from `observer.getOptimisticResult(options)`, so a
 *    new key or `enabled` flip is reflected in the same pass that changed it;
 *  - `observer.setOptions` and the subscription, which are what start and
 *    stop fetches, happen just after setup and after every options change;
 *  - every cache notification bumps a version signal that re-derives it.
 *
 * What a caller can rely on:
 *
 *  - Reading any field never suspends and never throws.
 *  - `data` is `undefined` while pending, while disabled with nothing cached,
 *    and after an error with nothing cached. After a failed refetch it stays
 *    the last good value, with `isError` true.
 *  - Every field is tracked on its own: an effect that reads only `data` does
 *    not re-run when `isFetching` flips.
 *  - The queries share the app's QueryClient, so `invalidateQueries`,
 *    `setQueryData`, the devtools and v6's `useMutation` all see them.
 *
 * One caveat, verified by probe: a plain signal write made in the same
 * synchronous frame as `mutation.mutate()` is held until the mutation settles,
 * and any memo or effect that reads both that signal and a field from here is
 * held with it, so the query's updates (optimistic ones included) freeze too.
 * Land such writes first with `onFlush(() => ...)` or `flush()` before calling
 * `mutate()`, as every call site in the app does today.
 */

/**
 * `QueryOptions`, plus `keepPrevious`.
 *
 * `keepPrevious: true` keeps showing the last data while a new key loads: the
 * result reports `status: "success"`, `isPending: false` and
 * `isPlaceholderData: true` until the new key answers. It is v5's
 * `placeholderData: keepPreviousData`, which v6's `useQuery` ignores.
 */
export type AppQueryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
> = QueryOptions<TQueryFnData, TError, TData, TQueryKey> & { keepPrevious?: boolean };

export type AppInfiniteQueryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
> = ReturnType<UseInfiniteQueryOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>> & {
  keepPrevious?: boolean;
};

/** A v5-shaped query result: `data` is `TData | undefined` and never suspends. */
export type AppQueryResult<TData = unknown, TError = DefaultError> = QueryObserverResult<
  TData,
  TError
>;

export type AppInfiniteQueryResult<
  TData = unknown,
  TError = DefaultError,
> = InfiniteQueryObserverResult<TData, TError>;

/** The reactive fields of a result. Each gets its own memo. */
const QUERY_FIELDS = [
  "data",
  "dataUpdatedAt",
  "error",
  "errorUpdatedAt",
  "errorUpdateCount",
  "failureCount",
  "failureReason",
  "fetchStatus",
  "isEnabled",
  "isError",
  "isFetched",
  "isFetchedAfterMount",
  "isFetching",
  "isInitialLoading",
  "isLoading",
  "isLoadingError",
  "isPaused",
  "isPending",
  "isPlaceholderData",
  "isRefetchError",
  "isRefetching",
  "isStale",
  "isSuccess",
  "status",
] as const;

const INFINITE_FIELDS = [
  "hasNextPage",
  "hasPreviousPage",
  "isFetchNextPageError",
  "isFetchPreviousPageError",
  "isFetchingNextPage",
  "isFetchingPreviousPage",
] as const;

type AnyOptions = Record<string, unknown> & { keepPrevious?: boolean };
type AnyResult = Record<string, unknown>;

/**
 * Mirrors one query-core observer into a stable object of tracked getters.
 *
 * `methods` are the result's functions (`refetch`, `fetchNextPage`). They are
 * bound to the observer and never change, so they are plain properties.
 */
function useObserverResult(
  options: Accessor<AnyOptions>,
  Observer: typeof QueryObserver,
  fields: readonly string[],
  methods: readonly string[],
  queryClient?: Accessor<QueryClient>,
): AnyResult {
  // Resolved once. No call site swaps clients mid-life, and a query that
  // outlived its client would have nothing to report to anyway.
  const client = useQueryClient(queryClient?.());

  const defaultedOptions = createMemo(() => {
    const { keepPrevious, ...rest } = options();
    if (keepPrevious && rest.placeholderData === undefined) {
      rest.placeholderData = keepPreviousData;
    }
    const defaulted = client.defaultQueryOptions(rest as never);
    // Report "fetching" from the first read of a query that is about to fetch
    // on mount, instead of an idle frame before the subscription starts it.
    // oxlint-disable-next-line no-underscore-dangle -- query-core's own option name
    defaulted._optimisticResults = "optimistic";
    return defaulted;
  });

  // Bumped by every notification from the observer.
  const [version, setVersion] = createSignal(0);

  // Built inside the memo rather than the hook body, because it needs the
  // options and a hook body is not a tracking scope.
  let observer: QueryObserver | undefined;
  const result = createMemo(
    (): AnyResult => {
      version();
      const opts = defaultedOptions();
      observer ??= new Observer(client, opts);
      return observer.getOptimisticResult(opts) as unknown as AnyResult;
    },
    // The observer hands back a new object per change; the per-field memos
    // below are what decide whether a reader re-runs.
    { equals: false },
  );

  let disposed = false;
  let unsubscribe: (() => void) | undefined;
  let notifyQueued = false;
  let syncQueued = false;

  /**
   * Notifications are applied from a microtask, never inline.
   *
   * The observer calls its listeners synchronously from wherever the cache was
   * written. When that is a mutation's `onMutate`, the write happens inside
   * v6's `action`, and Solid holds a signal written there until the mutation
   * settles: the optimistic row would appear only once the server answered.
   * A microtask is outside the action and outside any component body or memo
   * that happened to touch the cache, so the write always lands at once.
   */
  const notify = () => {
    if (notifyQueued || disposed) return;
    notifyQueued = true;
    queueMicrotask(() => {
      notifyQueued = false;
      if (!disposed) setVersion((v) => v + 1);
    });
  };

  /**
   * Hands the observer the current options and subscribes on the first call.
   * Both can start a fetch, and a fetch calls `queryFn` synchronously. Query
   * functions here read their inputs from accessors (`tripId()`), like an
   * event handler does, so this also runs from a microtask: started straight
   * from the hook body or an effect, each of those reads would be reported as
   * an untracked read.
   */
  const sync = () => {
    syncQueued = false;
    if (disposed || !observer) return;
    observer.setOptions(defaultedOptions());
    if (!unsubscribe) {
      unsubscribe = observer.subscribe(notify);
      // Anything that changed between the first read and the subscription.
      observer.updateResult();
    }
    notify();
  };

  // The first sync is queued here, not left to the effect below. An effect
  // under a `<Loading>` boundary that is waiting on something else is held
  // until that settles, and the first fetch should not wait with it.
  syncQueued = true;
  // eslint-disable-next-line solid/reactivity -- sync reads the options as they are when the microtask runs; the effect below re-queues it when they change
  queueMicrotask(sync);
  createEffect(
    () => defaultedOptions(),
    () => {
      if (syncQueued || disposed) return;
      syncQueued = true;
      queueMicrotask(sync);
    },
  );

  onCleanup(() => {
    disposed = true;
    unsubscribe?.();
    unsubscribe = undefined;
  });

  const out: AnyResult = {};
  for (const field of fields) {
    const read = createMemo(() => result()[field]);
    Object.defineProperty(out, field, { get: read, enumerable: true });
  }
  for (const method of methods) {
    Object.defineProperty(out, method, {
      // The observer exists by the time anything can call this: the result
      // memo that builds it runs when it is created.
      value: (...args: unknown[]) =>
        (observer as unknown as Record<string, (...a: unknown[]) => unknown>)[method](...args),
      enumerable: true,
    });
  }
  return out;
}

/**
 * The app's `useQuery`. Takes v6's options (plus `keepPrevious`) and returns a
 * v5-shaped result whose `data` is `undefined` until there is some. See the
 * note at the top of this file for the exact contract.
 */
export function useAppQuery<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: Accessor<AppQueryOptions<TQueryFnData, TError, TData, TQueryKey>>,
  queryClient?: Accessor<QueryClient>,
): AppQueryResult<TData, TError> {
  return useObserverResult(
    options as unknown as Accessor<AnyOptions>,
    QueryObserver,
    QUERY_FIELDS,
    ["refetch"],
    queryClient,
  ) as unknown as AppQueryResult<TData, TError>;
}

/**
 * The app's `useInfiniteQuery`, with the same contract as `useAppQuery`:
 * `data` (`{ pages, pageParams }`) is `undefined` until the first page lands.
 */
export function useAppInfiniteQuery<
  TQueryFnData,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
>(
  options: Accessor<AppInfiniteQueryOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>>,
  queryClient?: Accessor<QueryClient>,
): AppInfiniteQueryResult<TData, TError> {
  return useObserverResult(
    options as unknown as Accessor<AnyOptions>,
    InfiniteQueryObserver as unknown as typeof QueryObserver,
    [...QUERY_FIELDS, ...INFINITE_FIELDS],
    ["refetch", "fetchNextPage", "fetchPreviousPage"],
    queryClient,
  ) as unknown as AppInfiniteQueryResult<TData, TError>;
}

/**
 * Kept as a named alias for queries that only make sense once authenticated.
 * Same behaviour — the distinction is documentation for the reader.
 */
export const useAuthedQuery = useAppQuery;
