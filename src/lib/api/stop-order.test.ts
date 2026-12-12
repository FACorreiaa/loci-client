import { describe, expect, it, vi } from "vite-plus/test";
import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient } from "@tanstack/solid-query";

vi.mock("~/lib/connect-transport", () => ({ transport: {} }));
vi.mock("~/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: () => true }),
}));

import { dropTripCapability } from "./trip-capability-state";
import { noteStopOrderUnimplemented, probeStopOrder, stopOrderCapabilityKey } from "./stop-order";

const failing = (code: Code) => ({
  suggestStopOrder: vi.fn(async () => {
    throw new ConnectError("x", code);
  }),
});

describe("probeStopOrder", () => {
  it("Unimplemented is old", async () => {
    expect(await probeStopOrder(failing(Code.Unimplemented))).toBe("old");
  });

  it.each([Code.InvalidArgument, Code.Unauthenticated])("%s is new", async (code) => {
    expect(await probeStopOrder(failing(code))).toBe("new");
  });

  it("sends an empty request, which a server that has the call refuses", async () => {
    const client = failing(Code.InvalidArgument);
    await probeStopOrder(client);
    expect(client.suggestStopOrder.mock.calls[0]).toEqual([
      expect.objectContaining({ points: [] }),
    ]);
  });

  it("an answer that says nothing about the server throws, so nothing is kept", async () => {
    await expect(probeStopOrder(failing(Code.Unavailable))).rejects.toThrow("x");
    await expect(probeStopOrder(failing(Code.Internal))).rejects.toThrow("x");
  });
});

describe("the stop-order answer", () => {
  it("turns old on an Unimplemented, and only then", () => {
    const qc = new QueryClient();
    qc.setQueryData(stopOrderCapabilityKey, "new");
    expect(noteStopOrderUnimplemented(qc, new ConnectError("x", Code.Internal))).toBe(false);
    expect(qc.getQueryData(stopOrderCapabilityKey)).toBe("new");
    expect(noteStopOrderUnimplemented(qc, new ConnectError("x", Code.Unimplemented))).toBe(true);
    expect(qc.getQueryData(stopOrderCapabilityKey)).toBe("old");
  });

  it("goes with signing out, like the trip-tracking answer", () => {
    const qc = new QueryClient();
    qc.setQueryData(stopOrderCapabilityKey, "new");
    dropTripCapability(qc);
    expect(qc.getQueryData(stopOrderCapabilityKey)).toBeUndefined();
  });
});
