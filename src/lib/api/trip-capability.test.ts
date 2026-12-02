// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createComponent } from "solid-js";
import { render } from "@solidjs/web";

vi.mock("~/lib/connect-transport", () => ({ transport: {} }));

const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock("~/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: () => auth.signedIn }),
}));

import {
  dropTripCapability,
  noteTripTrackingUnimplemented,
  probeTripTracking,
  tripCapabilityKey,
  useTripTracking,
} from "./trip-capability";

const failing = (code: Code) => ({
  listTripVersions: vi.fn(async () => {
    throw new ConnectError("x", code);
  }),
});
const ok = { listTripVersions: vi.fn(async () => ({}) as never) };

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const tick = () => new Promise((r) => setTimeout(r, 20));

const mount = (qc: QueryClient) => {
  let cap!: () => string;
  const Probe = () => {
    cap = useTripTracking();
    return null;
  };
  const dispose = render(
    () =>
      createComponent(QueryClientProvider, {
        client: qc,
        get children() {
          return createComponent(Probe, {});
        },
      }),
    document.createElement("div"),
  );
  return { cap: () => cap(), dispose };
};

describe("probeTripTracking", () => {
  it("Unimplemented is old", async () => {
    expect(await probeTripTracking(failing(Code.Unimplemented))).toBe("old");
  });

  it.each([Code.NotFound, Code.InvalidArgument, Code.PermissionDenied, Code.FailedPrecondition])(
    "%s is new",
    async (code) => {
      expect(await probeTripTracking(failing(code))).toBe("new");
    },
  );

  it("success is new", async () => {
    expect(await probeTripTracking(ok)).toBe("new");
  });

  it("sends the nil trip id with a one-row page", async () => {
    const listTripVersions = vi.fn(async (_req: unknown) => ({}) as never);
    await probeTripTracking({ listTripVersions });
    const req = listTripVersions.mock.calls[0]?.[0] as {
      tripId: string;
      pagination: { page: number; pageSize: number };
    };
    expect(req.tripId).toBe("00000000-0000-0000-0000-000000000000");
    expect(req.pagination.page).toBe(1);
    expect(req.pagination.pageSize).toBe(1);
  });

  it("a network error throws", async () => {
    await expect(probeTripTracking(failing(Code.Unavailable))).rejects.toThrow("x");
    await expect(
      probeTripTracking({
        listTripVersions: async () => {
          throw new TypeError("fetch failed");
        },
      }),
    ).rejects.toThrow("fetch failed");
  });
});

describe("noteTripTrackingUnimplemented", () => {
  it("flips new to old", () => {
    const qc = newClient();
    qc.setQueryData(tripCapabilityKey, "new");
    expect(noteTripTrackingUnimplemented(qc, new ConnectError("x", Code.Unimplemented))).toBe(true);
    expect(qc.getQueryData(tripCapabilityKey)).toBe("old");
  });

  it("ignores other codes", () => {
    const qc = newClient();
    qc.setQueryData(tripCapabilityKey, "new");
    expect(noteTripTrackingUnimplemented(qc, new ConnectError("x", Code.NotFound))).toBe(false);
    expect(noteTripTrackingUnimplemented(qc, new Error("boom"))).toBe(false);
    expect(qc.getQueryData(tripCapabilityKey)).toBe("new");
  });
});

describe("useTripTracking", () => {
  afterEach(() => {
    auth.signedIn = true;
    vi.restoreAllMocks();
  });

  it("signed out never probes", async () => {
    auth.signedIn = false;
    const qc = newClient();
    const fetchSpy = vi.spyOn(qc, "fetchQuery");
    const { cap, dispose } = mount(qc);
    await tick();
    expect(cap()).toBe("unknown");
    expect(qc.getQueryCache().find({ queryKey: tripCapabilityKey })?.state.fetchStatus).not.toBe(
      "fetching",
    );
    expect(qc.getQueryData(tripCapabilityKey)).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
    dispose();
  });

  it("is unknown until a result is cached, then reports it", async () => {
    const qc = newClient();
    qc.setQueryData(tripCapabilityKey, "new");
    const { cap, dispose } = mount(qc);
    expect(cap()).toBe("new");
    dispose();
  });

  it("a network error caches nothing and reads unknown", async () => {
    const qc = newClient();
    // The default client runs on an empty transport, so the probe throws a non-Connect error.
    const { cap, dispose } = mount(qc);
    await tick();
    expect(cap()).toBe("unknown");
    expect(qc.getQueryData(tripCapabilityKey)).toBeUndefined();
    dispose();
  });

  it("sign-out removes the capability query", () => {
    const qc = newClient();
    qc.setQueryData(tripCapabilityKey, "new");
    dropTripCapability(qc);
    expect(qc.getQueryData(tripCapabilityKey)).toBeUndefined();
    expect(qc.getQueryCache().find({ queryKey: tripCapabilityKey })).toBeUndefined();
  });
});

describe("module graph", () => {
  // trip-capability imports useAuth, so AuthContext importing it back is a
  // cycle. AuthContext must take what it needs from the auth-free module.
  it("AuthContext imports the capability from trip-capability-state, not trip-capability", () => {
    const source = readFileSync(resolve(process.cwd(), "src/contexts/AuthContext.tsx"), "utf8");
    expect(source).not.toMatch(/from\s+["'][~@]\/lib\/api\/trip-capability["']/);
    expect(source).toMatch(/from\s+["'][~@]\/lib\/api\/trip-capability-state["']/);
  });
});
