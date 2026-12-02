// @vitest-environment happy-dom
//
// Optimistic edits under solid-query v6, which no longer carries a rollback
// "context" from onMutate to onError (see optimistic.ts).

import { afterEach, describe, expect, it } from "vite-plus/test";
import { createRoot } from "solid-js";
import { QueryClient, useMutation } from "@tanstack/solid-query";
import { optimisticUpdate } from "./optimistic";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const KEY = ["rows"];
const without = (rows: string[] | undefined, id: string) => rows?.filter((r) => r !== id);

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
});

/** A delete-row mutation whose server answer the test controls, per id. */
function setup(client: QueryClient) {
  const server = new Map<string, ReturnType<typeof deferred>>();
  const optimistic = optimisticUpdate<string, string[]>(client, () => KEY, without);
  const mutation = createRoot((d) => {
    dispose = d;
    return useMutation(
      () => ({
        mutationFn: (id: string) => {
          const answer = deferred();
          server.set(id, answer);
          return answer.promise;
        },
        onError: (_error: unknown, id: string) => optimistic.rollback(id),
        onMutate: optimistic.apply,
        onSettled: (_data: unknown, _error: unknown, id: string) => optimistic.release(id),
      }),
      () => client,
    );
  });
  const run = (id: string) =>
    mutation
      .mutate(id)
      .then(() => "ok")
      .catch((error: Error) => error.message);
  return { run, server };
}

describe("optimisticUpdate", () => {
  it("writes the edit before the server answers and keeps it on success", async () => {
    const client = new QueryClient();
    client.setQueryData(KEY, ["a", "b", "c"]);
    const { run, server } = setup(client);

    const done = run("b");
    await tick();
    expect(client.getQueryData(KEY)).toEqual(["a", "c"]);

    server.get("b")!.resolve();
    expect(await done).toBe("ok");
    expect(client.getQueryData(KEY)).toEqual(["a", "c"]);
  });

  it("puts the row back when the server refuses", async () => {
    const client = new QueryClient();
    client.setQueryData(KEY, ["a", "b", "c"]);
    const { run, server } = setup(client);

    const done = run("b");
    await tick();
    expect(client.getQueryData(KEY)).toEqual(["a", "c"]);

    server.get("b")!.reject(new Error("refused"));
    expect(await done).toBe("refused");
    expect(client.getQueryData(KEY)).toEqual(["a", "b", "c"]);
  });

  it("is not overwritten by a fetch that was in flight when it was made", async () => {
    const client = new QueryClient();
    client.setQueryData(KEY, ["a", "b", "c"]);
    let answerStale!: (rows: string[]) => void;
    const stale = new Promise<string[]>((res) => {
      answerStale = res;
    });
    // A refetch is under way and will answer with the row still in it.
    const refetch = client.fetchQuery({ queryKey: KEY, queryFn: () => stale, staleTime: 0 });
    refetch.catch(() => {});
    await tick();
    expect(client.getQueryState(KEY)?.fetchStatus).toBe("fetching");

    const { run, server } = setup(client);
    const done = run("b");
    await tick();
    expect(client.getQueryData(KEY)).toEqual(["a", "c"]);
    expect(client.getQueryState(KEY)?.fetchStatus).toBe("idle");

    answerStale(["a", "b", "c"]);
    await tick();
    expect(client.getQueryData(KEY)).toEqual(["a", "c"]);

    server.get("b")!.resolve();
    expect(await done).toBe("ok");
  });

  it("gives overlapping mutations their own snapshot", async () => {
    const client = new QueryClient();
    client.setQueryData(KEY, ["a", "b", "c"]);
    const { run, server } = setup(client);

    const first = run("a");
    const second = run("b");
    await tick();
    expect(client.getQueryData(KEY)).toEqual(["c"]);

    // The second fails: it restores what it saw, which is the list after the
    // first edit, not the list from before either of them.
    server.get("b")!.reject(new Error("refused"));
    expect(await second).toBe("refused");
    expect(client.getQueryData(KEY)).toEqual(["b", "c"]);

    server.get("a")!.resolve();
    expect(await first).toBe("ok");
    expect(client.getQueryData(KEY)).toEqual(["b", "c"]);
  });

  it("leaves an empty cache alone, on the way in and on the way back", async () => {
    const client = new QueryClient();
    const { run, server } = setup(client);

    const done = run("b");
    await tick();
    expect(client.getQueryData(KEY)).toBeUndefined();

    server.get("b")!.reject(new Error("refused"));
    expect(await done).toBe("refused");
    expect(client.getQueryData(KEY)).toBeUndefined();
  });
});
