// @vitest-environment happy-dom
//
// The compat layer's contract (see authed-query.ts): a v5-shaped result on the
// v6 cache. Reading `data` never suspends and never throws; it is `undefined`
// until there is some.
//
// happy-dom, not node: solid-query decides "server or client" from `window` at
// import time, and its server half behaves differently.

import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createComponent, createEffect, createRoot, createSignal, flush } from "solid-js";
import { render } from "@solidjs/web";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  type InfiniteData,
} from "@tanstack/solid-query";
import { useAppInfiniteQuery, useAppQuery } from "./authed-query";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

/**
 * Mounts `setup` in a root and records what `read` returns each time it
 * changes. `read` runs as an effect's compute: had a field suspended or
 * thrown, the snapshot would never have been recorded.
 */
function observe<TResult, TSeen>(setup: () => TResult, read: (result: TResult) => TSeen) {
  const seen: TSeen[] = [];
  let result!: TResult;
  const dispose = createRoot((d) => {
    result = setup();
    createEffect(
      () => read(result),
      (value) => {
        seen.push(value);
      },
    );
    return d;
  });
  return { seen, result, dispose, last: () => seen[seen.length - 1] };
}

let cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.forEach((fn) => fn());
  cleanup = [];
  vi.restoreAllMocks();
});

describe("useAppQuery", () => {
  it("reads data as undefined while pending, then the data", async () => {
    const client = newClient();
    const gate = deferred<string>();
    const q = observe(
      () =>
        useAppQuery(
          () => ({ queryKey: ["pending"], queryFn: () => gate.promise }),
          () => client,
        ),
      (r) => ({
        data: r.data,
        status: r.status,
        isPending: r.isPending,
        isLoading: r.isLoading,
        isFetching: r.isFetching,
        isSuccess: r.isSuccess,
      }),
    );
    cleanup.push(q.dispose);

    await tick();
    expect(q.last()).toEqual({
      data: undefined,
      status: "pending",
      isPending: true,
      isLoading: true,
      isFetching: true,
      isSuccess: false,
    });

    gate.resolve("hello");
    await tick();
    expect(q.last()).toEqual({
      data: "hello",
      status: "success",
      isPending: false,
      isLoading: false,
      isFetching: false,
      isSuccess: true,
    });
  });

  it("reads data as undefined after an error, with isError and the error", async () => {
    const client = newClient();
    const q = observe(
      () =>
        useAppQuery(
          () => ({
            queryFn: async (): Promise<string> => {
              throw new Error("boom");
            },
            queryKey: ["error"],
          }),
          () => client,
        ),
      (r) => ({ data: r.data, error: r.error, isError: r.isError, isPending: r.isPending }),
    );
    cleanup.push(q.dispose);

    await tick(5);
    expect(q.last()).toMatchObject({ data: undefined, isError: true, isPending: false });
    expect(q.last().error?.message).toBe("boom");
  });

  it("keeps the last data when a refetch fails", async () => {
    const client = newClient();
    let fail = false;
    const q = observe(
      () =>
        useAppQuery(
          () => ({
            queryFn: async () => {
              if (fail) throw new Error("later");
              return "first";
            },
            queryKey: ["refetch-error"],
          }),
          () => client,
        ),
      (r) => ({ data: r.data, isError: r.isError }),
    );
    cleanup.push(q.dispose);

    await tick(5);
    expect(q.last()).toEqual({ data: "first", isError: false });

    fail = true;
    await q.result.refetch();
    expect(q.result.isError).toBe(true);
    expect(q.result.data).toBe("first");
    await tick();
    expect(q.last()).toEqual({ data: "first", isError: true });
  });

  it("stays idle and undefined while disabled, and fetches once enabled", async () => {
    const client = newClient();
    const [enabled, setEnabled] = createSignal(false);
    const queryFn = vi.fn(async () => "on");
    const q = observe(
      () =>
        useAppQuery(
          () => ({ queryKey: ["disabled"], queryFn, enabled: enabled() }),
          () => client,
        ),
      (r) => ({
        data: r.data,
        isPending: r.isPending,
        isLoading: r.isLoading,
        isFetching: r.isFetching,
        fetchStatus: r.fetchStatus,
      }),
    );
    cleanup.push(q.dispose);

    await tick(5);
    expect(queryFn).not.toHaveBeenCalled();
    expect(q.last()).toEqual({
      data: undefined,
      isPending: true,
      isLoading: false,
      isFetching: false,
      fetchStatus: "idle",
    });

    setEnabled(true);
    await tick(5);
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(q.last()).toMatchObject({ data: "on", isPending: false });
  });

  it("goes back to pending on a new key, without holding the old data", async () => {
    const client = newClient();
    const [id, setId] = createSignal("a");
    const gates = { a: deferred<string>(), b: deferred<string>() };
    const q = observe(
      () =>
        useAppQuery(
          () => ({
            queryKey: ["key", id()],
            queryFn: () => gates[id() as "a" | "b"].promise,
          }),
          () => client,
        ),
      // eslint-disable-next-line solid/reactivity -- observe() runs this as an effect's compute
      (r) => ({ id: id(), data: r.data, isPending: r.isPending }),
    );
    cleanup.push(q.dispose);

    gates.a.resolve("data-a");
    await tick(5);
    expect(q.last()).toEqual({ id: "a", data: "data-a", isPending: false });

    setId("b");
    flush();
    // The key and its result change in the same pass: the old data is never
    // paired with the new key.
    expect(q.last()).toEqual({ id: "b", data: undefined, isPending: true });

    gates.b.resolve("data-b");
    await tick(5);
    expect(q.last()).toEqual({ id: "b", data: "data-b", isPending: false });
    expect(q.seen).not.toContainEqual({ id: "b", data: "data-a", isPending: false });
  });

  it("keepPrevious shows the last data, as a success, while a new key loads", async () => {
    const client = newClient();
    const [id, setId] = createSignal("a");
    const gates = { a: deferred<string>(), b: deferred<string>() };
    const q = observe(
      () =>
        useAppQuery(
          () => ({
            queryKey: ["keep", id()],
            queryFn: () => gates[id() as "a" | "b"].promise,
            keepPrevious: true,
          }),
          () => client,
        ),
      (r) => ({
        data: r.data,
        isPending: r.isPending,
        status: r.status,
        isPlaceholderData: r.isPlaceholderData,
        isFetching: r.isFetching,
      }),
    );
    cleanup.push(q.dispose);

    await tick();
    // Nothing to keep yet: the first load is an ordinary pending query.
    expect(q.last()).toMatchObject({ data: undefined, isPending: true });

    gates.a.resolve("data-a");
    await tick(5);
    setId("b");
    await tick(5);
    expect(q.last()).toEqual({
      data: "data-a",
      isPending: false,
      status: "success",
      isPlaceholderData: true,
      isFetching: true,
    });

    gates.b.resolve("data-b");
    await tick(5);
    expect(q.last()).toEqual({
      data: "data-b",
      isPending: false,
      status: "success",
      isPlaceholderData: false,
      isFetching: false,
    });
  });

  it("tracks each field on its own", async () => {
    const client = newClient();
    let n = 0;
    const result = { value: 1 };
    const q = observe(
      () =>
        useAppQuery(
          () => ({
            queryKey: ["fields"],
            queryFn: async () => {
              n++;
              return result;
            },
          }),
          () => client,
        ),
      (r) => r.data,
    );
    cleanup.push(q.dispose);

    await tick(5);
    expect(q.seen).toEqual([undefined, result]);

    // A refetch that returns the same data flips isFetching twice. A reader of
    // `data` alone must not hear about it.
    await client.invalidateQueries({ queryKey: ["fields"] });
    await tick(5);
    expect(n).toBe(2);
    expect(q.seen).toEqual([undefined, result]);
  });

  it("does not report a queryFn's signal reads as untracked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = newClient();
    const [id, setId] = createSignal(1);
    const q = observe(
      () =>
        useAppQuery(
          () => ({ queryKey: ["reads", id()], queryFn: async () => `item-${id()}` }),
          () => client,
        ),
      (r) => r.data,
    );
    cleanup.push(q.dispose);

    await tick(5);
    setId(2);
    await tick(5);
    expect(q.last()).toBe("item-2");
    const reported = [...warn.mock.calls, ...error.mock.calls].flat().join("\n");
    expect(reported).not.toContain("STRICT_READ_UNTRACKED");
    expect(reported).not.toContain("REACTIVE_WRITE_IN_OWNED_SCOPE");
  });

  it("stops listening once its owner is disposed", async () => {
    const client = newClient();
    const q = observe(
      () =>
        useAppQuery(
          () => ({ queryKey: ["dispose"], queryFn: async () => "x" }),
          () => client,
        ),
      (r) => r.data,
    );
    await tick(5);
    expect(
      client
        .getQueryCache()
        .find({ queryKey: ["dispose"] })
        ?.getObserversCount(),
    ).toBe(1);
    q.dispose();
    expect(
      client
        .getQueryCache()
        .find({ queryKey: ["dispose"] })
        ?.getObserversCount(),
    ).toBe(0);
  });
});

describe("useAppQuery inside a rendered component", () => {
  // How every call site uses it: no client argument, called from a component
  // body under the provider. A component body is where Solid arms its
  // untracked-read and owned-write diagnostics, which a bare root does not.
  it("finds the client from context, renders the data and reports nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = newClient();
    const [id, setId] = createSignal(1);
    const host = document.createElement("div");

    const Item = () => {
      const query = useAppQuery(() => ({
        queryFn: async () => `item-${id()}`,
        queryKey: ["rendered", id()],
      }));
      return (() => (query.isPending ? "loading" : query.data)) as unknown as Element;
    };
    const dispose = render(
      () =>
        createComponent(QueryClientProvider, {
          client,
          get children() {
            return createComponent(Item, {});
          },
        }),
      host,
    );

    expect(host.textContent).toBe("loading");
    await tick(5);
    expect(host.textContent).toBe("item-1");

    setId(2);
    await tick(5);
    expect(host.textContent).toBe("item-2");

    const observers = () =>
      client
        .getQueryCache()
        .find({ queryKey: ["rendered", 2] })
        ?.getObserversCount();
    expect(observers()).toBe(1);
    dispose();
    expect(observers()).toBe(0);

    const reported = [...warn.mock.calls, ...error.mock.calls].flat().join("\n");
    expect(reported).not.toMatch(/\[[A-Z_]{6,}\]/);
  });
});

describe("useAppQuery with a v6 mutation", () => {
  // v6 runs a mutation inside a Solid action, which holds ordinary writes made
  // in onMutate until it settles. An optimistic cache write has to show before
  // the server answers, or it is not optimistic.
  it("shows an optimistic cache write while the mutation is in flight, and the rollback", async () => {
    const client = newClient();
    const server = deferred<void>();
    const key = ["optimistic"];
    let previous: string | undefined;

    const q = observe(
      () => {
        const query = useAppQuery(
          () => ({ queryKey: key, queryFn: async () => "server" }),
          () => client,
        );
        const mutation = useMutation(
          () => ({
            mutationFn: async (_next: string) => {
              await server.promise;
              throw new Error("refused");
            },
            onMutate: (next: string) => {
              previous = client.getQueryData<string>(key);
              client.setQueryData(key, next);
            },
            onError: () => {
              client.setQueryData(key, previous);
            },
          }),
          () => client,
        );
        return { query, mutation };
      },
      (r) => r.query.data,
    );
    cleanup.push(q.dispose);

    await tick(5);
    expect(q.last()).toBe("server");

    const settled = q.result.mutation.mutate("optimistic").catch((error: Error) => error.message);
    await tick(5);
    expect(q.last()).toBe("optimistic");

    server.resolve();
    expect(await settled).toBe("refused");
    await tick(5);
    expect(q.last()).toBe("server");
  });
});

describe("useAppInfiniteQuery", () => {
  it("is undefined while pending, then pages, and can fetch the next one", async () => {
    const client = newClient();
    const first = deferred<void>();
    const q = observe(
      () =>
        useAppInfiniteQuery(
          () => ({
            queryKey: ["infinite"],
            initialPageParam: 0,
            queryFn: async ({ pageParam }: { pageParam: number }) => {
              await first.promise;
              return { page: pageParam, next: pageParam < 1 ? pageParam + 1 : undefined };
            },
            getNextPageParam: (last: { next?: number }) => last.next,
          }),
          () => client,
        ),
      (r) => ({
        pages: (r.data as InfiniteData<{ page: number }> | undefined)?.pages.map((p) => p.page),
        isPending: r.isPending,
        hasNextPage: r.hasNextPage,
        isFetchingNextPage: r.isFetchingNextPage,
      }),
    );
    cleanup.push(q.dispose);

    await tick();
    expect(q.last()).toEqual({
      pages: undefined,
      isPending: true,
      hasNextPage: false,
      isFetchingNextPage: false,
    });

    first.resolve();
    await tick(5);
    expect(q.last()).toEqual({
      pages: [0],
      isPending: false,
      hasNextPage: true,
      isFetchingNextPage: false,
    });

    await q.result.fetchNextPage();
    await tick(5);
    expect(q.last()).toEqual({
      pages: [0, 1],
      isPending: false,
      hasNextPage: false,
      isFetchingNextPage: false,
    });
    expect(q.seen).toContainEqual({
      pages: [0],
      isPending: false,
      hasNextPage: true,
      isFetchingNextPage: true,
    });
  });

  it("reads data as undefined after an error", async () => {
    const client = newClient();
    const q = observe(
      () =>
        useAppInfiniteQuery(
          () => ({
            getNextPageParam: (last: { next?: number }) => last.next,
            initialPageParam: 0,
            queryFn: async (): Promise<{ next?: number }> => {
              throw new Error("boom");
            },
            queryKey: ["infinite-error"],
          }),
          () => client,
        ),
      (r) => ({ data: r.data, isError: r.isError }),
    );
    cleanup.push(q.dispose);

    await tick(5);
    expect(q.last()).toEqual({ data: undefined, isError: true });
  });
});
