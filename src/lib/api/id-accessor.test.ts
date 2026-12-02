// @vitest-environment happy-dom
//
// The detail hooks take their id as a string or as an accessor. With an
// accessor the query has to follow it: a route that swaps `/places/a` for
// `/places/b` reuses the component, so nothing remounts the hook.

import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createComponent, createSignal } from "solid-js";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";

const getPOI = vi.fn(async (_request: { poiId: string }) => ({ poi: undefined }));

vi.mock("../connect-transport", () => ({ transport: {} }));
vi.mock("@connectrpc/connect", async (original) => ({
  ...(await original<typeof import("@connectrpc/connect")>()),
  createClient: () => ({ getPOI }),
}));

const { usePOIDetails } = await import("./pois");
const { read } = await import("./shared");

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  getPOI.mockClear();
});

/** Runs a hook in a component under a fresh QueryClient. */
function mount(hook: () => void) {
  const Probe = () => {
    hook();
    return null;
  };
  dispose = render(
    () =>
      createComponent(QueryClientProvider, {
        client: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
        get children() {
          return createComponent(Probe, {});
        },
      }),
    document.createElement("div"),
  );
}

describe("read", () => {
  it("returns a plain value and calls an accessor", () => {
    expect(read("a")).toBe("a");
    expect(read(() => "b")).toBe("b");
  });
});

describe("usePOIDetails", () => {
  it("still takes a plain string", async () => {
    mount(() => usePOIDetails("a"));
    await tick();
    expect(getPOI.mock.calls.map(([request]) => request.poiId)).toEqual(["a"]);
  });

  it("follows an accessor to a new id, and waits while it is empty", async () => {
    const [id, setId] = createSignal("");
    mount(() => usePOIDetails(id));
    await tick();
    expect(getPOI).not.toHaveBeenCalled();

    setId("a");
    await tick();
    setId("b");
    await tick();
    expect(getPOI.mock.calls.map(([request]) => request.poiId)).toEqual(["a", "b"]);
  });
});
