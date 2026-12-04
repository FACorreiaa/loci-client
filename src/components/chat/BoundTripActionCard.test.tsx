// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// GetTrip answers once the test lets it, so the card can be seen before the trip loads.
// `cached` is the trip's offline copy, which useTrip serves as placeholder data.
const wire = vi.hoisted(() => ({
  gate: Promise.withResolvers<void>(),
  calls: [] as string[],
  cached: undefined as undefined | { id: string; version: bigint },
}));
vi.mock("@/lib/api", () => ({ chatService: {} }));
vi.mock("~/lib/connect-transport", () => ({
  transport: {
    unary: async (method: { name: string; output: never }) => {
      wire.calls.push(method.name);
      if (method.name === "GetTrip") await wire.gate.promise;
      const init = method.name === "GetTrip" ? { id: "t1", title: "Lisbon", version: 7n } : {};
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
vi.mock("~/lib/trip-offline-cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/lib/trip-offline-cache")>()),
  getCachedTrip: (id: string) =>
    wire.cached?.id === id
      ? { ...wire.cached, title: "Lisbon", days: [], stays: [], flights: [] }
      : undefined,
}));

import { create } from "@bufbuild/protobuf";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { ActionProposalSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import type { TripActionApi } from "~/lib/api/trip-actions";
import BoundTripActionCard from "./BoundTripActionCard";

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

const proposal = create(ActionProposalSchema, {
  id: "p1",
  tripId: "t1",
  summary: "Set the trip's dates to 12 Nov – 17 Nov 2026.",
  action: { kind: { case: "setDates", value: { startDate: "2026-11-12", endDate: "2026-11-17" } } },
});

let dispose: (() => void) | undefined;
let host: HTMLElement;
let api: TripActionApi;
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const mount = () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  dispose = render(
    () => (
      <QueryClientProvider client={qc}>
        <BoundTripActionCard
          proposal={proposal}
          onApplied={vi.fn()}
          onDismissed={vi.fn()}
          api={api}
        />
      </QueryClientProvider>
    ),
    host,
  );
};

beforeEach(() => {
  wire.gate = Promise.withResolvers<void>();
  wire.calls = [];
  wire.cached = undefined;
  api = { apply: vi.fn(async () => ({})), dismiss: vi.fn(async () => {}) };
});
afterEach(() => {
  dispose?.();
  document.body.innerHTML = "";
});

describe("BoundTripActionCard", () => {
  it("is disabled until its trip has loaded, then applies against that version", async () => {
    mount();
    await flush();
    expect(q("bound-trip-action")).not.toBeNull();
    expect(wire.calls).toContain("GetTrip");
    expect((q("trip-action-confirm") as HTMLButtonElement).disabled).toBe(true);

    wire.gate.resolve();
    await flush();
    const confirm = q("trip-action-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    confirm.click();
    await flush();
    expect(api.apply).toHaveBeenCalledWith("p1", undefined, 7n);
  });

  it("does not apply against the trip's offline copy while GetTrip is out", async () => {
    wire.cached = { id: "t1", version: 6n };
    mount();
    await flush();
    expect((q("trip-action-confirm") as HTMLButtonElement).disabled).toBe(true);

    wire.gate.resolve();
    await flush();
    q("trip-action-confirm")!.click();
    await flush();
    expect(api.apply).toHaveBeenCalledWith("p1", undefined, 7n);
  });
});
