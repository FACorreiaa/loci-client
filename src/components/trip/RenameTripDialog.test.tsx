// @vitest-environment happy-dom
// `settle` applies queued reactive writes: each simulated event below is its
// own turn for a real user, so its writes must land before the next one fires.
import { createSignal, flush as settle } from "solid-js";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Code, ConnectError } from "@connectrpc/connect";

// The rename hook captures `tripTracking.rename` when trips.ts loads, so the
// fake sits on the wire: it records the request and answers or fails it.
const wire = vi.hoisted(() => ({
  calls: [] as Record<string, unknown>[],
  fail: undefined as undefined | Error,
}));
vi.mock("~/lib/connect-transport", () => ({
  transport: {
    unary: async (
      method: { name: string; output: never },
      _s: unknown,
      _t: unknown,
      _h: unknown,
      message: Record<string, unknown>,
    ) => {
      if (method.name === "RenameTrip") wire.calls.push(message);
      if (wire.fail) throw wire.fail;
      return {
        stream: false,
        method,
        header: new Headers(),
        trailer: new Headers(),
        message: create(method.output),
      };
    },
  },
}));

import { create } from "@bufbuild/protobuf";
import type { Trip } from "~/lib/api/trips";
import RenameTripDialog from "./RenameTripDialog";

const baseTrip = { id: "t1", title: "Lisbon weekend", version: 4n, days: [] } as unknown as Trip;
let setTrip: (t: Trip) => void;

let host: HTMLDivElement;
let dispose: () => void;
let qc: QueryClient;
const onClose = vi.fn();

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  const [currentTrip, set] = createSignal(baseTrip);
  setTrip = set;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  onClose.mockReset();
  wire.calls = [];
  wire.fail = undefined;
  dispose = render(
    () => (
      <QueryClientProvider client={qc}>
        <RenameTripDialog trip={currentTrip()} open onClose={onClose} />
      </QueryClientProvider>
    ),
    host,
  );
});
afterEach(() => {
  dispose();
  host.remove();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const input = () => document.body.querySelector("input") as HTMLInputElement;
const type = (v: string) => {
  input().value = v;
  input().dispatchEvent(new Event("input", { bubbles: true }));
  settle();
};
const save = async () => {
  const btn = [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "Save",
  )!;
  btn.click();
  await new Promise((r) => setTimeout(r, 0));
};

describe("RenameTripDialog", () => {
  it("rename rejects an empty title", async () => {
    type("   ");
    await save();
    expect(wire.calls).toHaveLength(0);
    expect(document.body.textContent).toContain("Enter a title");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("rejects a title over 120 characters", async () => {
    type("x".repeat(121));
    await save();
    expect(wire.calls).toHaveLength(0);
    expect(document.body.textContent).toContain("120");
  });

  it("saves the trimmed title against the version it saw", async () => {
    type("  Porto  ");
    await save();
    expect(wire.calls).toHaveLength(1);
    expect(wire.calls[0]).toMatchObject({ tripId: "t1", title: "Porto", baseVersion: 4n });
    expect(onClose).toHaveBeenCalled();
  });

  it("sends the newer version when an edit has moved the cached trip past the row", async () => {
    // An edit in the editor updated the detail cache; the list row is behind.
    qc.setQueryData(["trips", "detail", "t1"], { ...baseTrip, version: 7n });
    type("Porto");
    await save();
    expect(wire.calls[0]).toMatchObject({ baseVersion: 7n });

    // An older cached detail never wins over the row.
    qc.setQueryData(["trips", "detail", "t1"], { ...baseTrip, version: 2n });
    type("Porto 2");
    await save();
    expect(wire.calls[1]).toMatchObject({ baseVersion: 4n });
  });

  it("says the trip changed on a conflict and refetches", async () => {
    wire.fail = new ConnectError("stale", Code.FailedPrecondition);
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    type("Porto");
    await save();
    expect(document.body.textContent).toContain("This trip changed. Try again.");
    expect(invalidate).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("retries after a conflict with the refetched version", async () => {
    wire.fail = new ConnectError("stale", Code.FailedPrecondition);
    type("Porto");
    await save();
    expect(wire.calls[0]).toMatchObject({ baseVersion: 4n });

    // The list refetch lands: same trip, newer version. The typed text stays.
    setTrip({ ...baseTrip, version: 5n, title: "Lisbon weekend (edited)" });
    settle();
    wire.fail = undefined;
    expect(input().value).toBe("Porto");
    await save();
    expect(wire.calls[1]).toMatchObject({ title: "Porto", baseVersion: 5n });
    expect(onClose).toHaveBeenCalled();
  });
});
