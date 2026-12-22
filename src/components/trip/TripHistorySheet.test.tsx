// @vitest-environment happy-dom
import { createSignal } from "solid-js";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { Code, ConnectError } from "@connectrpc/connect";

const wire = vi.hoisted(() => ({
  restores: [] as Record<string, unknown>[],
  restoreFail: undefined as undefined | Error,
  versions: [] as Record<string, unknown>[],
  lists: 0,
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
      let init: Record<string, unknown> = {};
      if (method.name === "ListTripVersions") {
        wire.lists++;
        init = { versions: wire.versions };
      }
      if (method.name === "RestoreTripVersion") {
        wire.restores.push(message);
        if (wire.restoreFail) throw wire.restoreFail;
      }
      return {
        stream: false,
        method,
        header: new Headers(),
        trailer: new Headers(),
        message: create(method.output, init as never),
      };
    },
  },
}));

import { create } from "@bufbuild/protobuf";
import { tripKeys } from "~/lib/api/trips";
import TripHistorySheet from "./TripHistorySheet";

const ago = (ms: number) => ({ seconds: BigInt(Math.floor((Date.now() - ms) / 1000)), nanos: 0 });
const HOUR = 3_600_000;

let host: HTMLDivElement;
let dispose: () => void;
let qc: QueryClient;
const onClose = vi.fn();

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};
const buttons = (label: string) =>
  [...document.body.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);

beforeEach(async () => {
  wire.restores = [];
  wire.restoreFail = undefined;
  wire.versions = [
    { version: 7n, createdAt: ago(HOUR), source: "editor", summary: "Moved lunch" },
    { version: 6n, createdAt: ago(5 * HOUR), source: "chat", summary: "" },
    { version: 5n, createdAt: ago(50 * HOUR), source: "rename", summary: "Renamed to Porto" },
  ];
  host = document.createElement("div");
  document.body.appendChild(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  onClose.mockReset();
  dispose = render(
    () => (
      <QueryClientProvider client={qc}>
        <TripHistorySheet tripId="t1" version={7n} open onClose={onClose} />
      </QueryClientProvider>
    ),
    host,
  );
  await flush();
});
afterEach(() => {
  dispose();
  host.remove();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("TripHistorySheet", () => {
  it("reopening after an edit shows the new version", async () => {
    // Mount again on a client as fresh-keeping as the app's (five minutes).
    dispose();
    document.body.innerHTML = "";
    host = document.createElement("div");
    document.body.appendChild(host);
    qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } } });
    const [open, setOpen] = createSignal(true);
    dispose = render(
      () => (
        <QueryClientProvider client={qc}>
          <TripHistorySheet tripId="t1" version={7n} open={open()} onClose={onClose} />
        </QueryClientProvider>
      ),
      host,
    );
    await flush();
    expect(document.body.textContent).toContain("Moved lunch");

    setOpen(false);
    await flush();
    // An edit elsewhere wrote version 8.
    wire.versions = [
      { version: 8n, createdAt: ago(1000), source: "editor", summary: "Added a day" },
      ...wire.versions,
    ];
    const before = wire.lists;
    setOpen(true);
    await flush();
    expect(wire.lists).toBe(before + 1);
    expect(document.body.textContent).toContain("Added a day");
  });

  it("rows show summary, label and relative time", () => {
    const text = document.body.textContent ?? "";
    expect(text).toContain("Moved lunch");
    expect(text).toContain("Edited");
    expect(text).toContain("1h ago");
    expect(text).toContain("Renamed to Porto");
    expect(text).toContain("Renamed");
  });

  it("an empty summary shows Version n", () => {
    expect(document.body.textContent).toContain("Version 6");
    expect(document.body.textContent).toContain("Lugarly");
  });

  it("the current version has no Restore", () => {
    expect(document.body.textContent).toContain("Current");
    expect(buttons("Restore")).toHaveLength(2);
  });

  it("Restore asks for confirmation with the agreed text", async () => {
    buttons("Restore")[0].click();
    await flush();
    expect(document.body.textContent).toContain(
      "Restore this version? Your current plan stays in history.",
    );
    expect(wire.restores).toHaveLength(0);

    const confirm = buttons("Restore").at(-1)!;
    confirm.click();
    await flush();
    expect(wire.restores).toHaveLength(1);
    expect(wire.restores[0]).toMatchObject({ tripId: "t1", version: 6n, baseVersion: 7n });
    expect(onClose).toHaveBeenCalled();
  });

  it("FailedPrecondition refetches and keeps the sheet open", async () => {
    wire.restoreFail = new ConnectError("stale", Code.FailedPrecondition);
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    buttons("Restore")[0].click();
    await flush();
    buttons("Restore").at(-1)!.click();
    await flush();
    expect(document.body.textContent).toContain("This trip changed. Try again.");
    expect(onClose).not.toHaveBeenCalled();
    const keys = invalidate.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    expect(keys).toContain(JSON.stringify(tripKeys.detail("t1")));
    expect(keys).toContain(JSON.stringify(tripKeys.versions("t1")));
  });
});
