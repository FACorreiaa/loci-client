// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createComponent, flush } from "solid-js";
import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { render } from "@solidjs/web";

const token = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("../auth/tokens", () => ({ getAuthToken: () => token.value }));

import { queryClient, queryUtils } from "../query-client";
import {
  entitlementsKey,
  mapEntitlements,
  stampShown,
  noteFixMyDayOff,
  noteTripProgressOff,
  useFixMyDay,
  useFixMyDayKnown,
  type Entitlements,
} from "./entitlements";

let qc: QueryClient;
beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  token.value = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("entitlements", () => {
  it("reads fixMyDay, false when absent", () => {
    expect(mapEntitlements({ fixMyDay: true }).fixMyDay).toBe(true);
    expect(mapEntitlements({}).fixMyDay).toBe(false);
  });
  it("Unimplemented flips the cached switch off at once", () => {
    qc.setQueryData(entitlementsKey, { ...mapEntitlements({}), fixMyDay: true });
    expect(noteFixMyDayOff(qc, new ConnectError("off", Code.Unimplemented))).toBe(true);
    expect(qc.getQueryData<Entitlements>(entitlementsKey)?.fixMyDay).toBe(false);
  });
  it("any other error leaves the switch", () => {
    qc.setQueryData(entitlementsKey, { ...mapEntitlements({}), fixMyDay: true });
    expect(noteFixMyDayOff(qc, new ConnectError("x", Code.Internal))).toBe(false);
    expect(qc.getQueryData<Entitlements>(entitlementsKey)?.fixMyDay).toBe(true);
  });
  it("reads tripProgress, false when absent", () => {
    expect(mapEntitlements({ tripProgress: true }).tripProgress).toBe(true);
    expect(mapEntitlements({}).tripProgress).toBe(false);
  });
  it("Unimplemented flips the cached trip progress switch off, and leaves fixMyDay", () => {
    qc.setQueryData(entitlementsKey, {
      ...mapEntitlements({}),
      tripProgress: true,
      fixMyDay: true,
    });
    expect(noteTripProgressOff(qc, new ConnectError("off", Code.Unimplemented))).toBe(true);
    expect(qc.getQueryData<Entitlements>(entitlementsKey)).toMatchObject({
      tripProgress: false,
      fixMyDay: true,
    });
  });
  it("any other error leaves the trip progress switch", () => {
    qc.setQueryData(entitlementsKey, { ...mapEntitlements({}), tripProgress: true });
    expect(noteTripProgressOff(qc, new ConnectError("x", Code.Internal))).toBe(false);
    expect(qc.getQueryData<Entitlements>(entitlementsKey)?.tripProgress).toBe(true);
  });
  it("a signed-out null stays null", () => {
    qc.setQueryData(entitlementsKey, null);
    noteFixMyDayOff(qc, new ConnectError("off", Code.Unimplemented));
    expect(qc.getQueryData(entitlementsKey)).toBeNull();
  });
  it("sign-out drops the cached entitlements", () => {
    queryClient.setQueryData(entitlementsKey, mapEntitlements({ fixMyDay: true }));
    queryUtils.removeUserData();
    expect(queryClient.getQueryData(entitlementsKey)).toBeUndefined();
  });
});

function mount() {
  const out = { switchOn: () => false, known: () => false };
  const host = document.createElement("div");
  const dispose = render(
    () =>
      createComponent(QueryClientProvider, {
        client: qc,
        get children() {
          out.switchOn = useFixMyDay();
          out.known = useFixMyDayKnown();
          return null;
        },
      }),
    host,
  );
  return { out, dispose };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 0));
    flush();
  }
};

describe("useFixMyDayKnown", () => {
  it("is true once a signed-out read has answered, with the switch off", async () => {
    const { out, dispose } = mount();
    await settle();
    expect(out.known()).toBe(true);
    expect(out.switchOn()).toBe(false);
    dispose();
  });
  it("waits while the answer is still loading", async () => {
    token.value = "tok";
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const { out, dispose } = mount();
    await settle();
    expect(out.known()).toBe(false);
    expect(out.switchOn()).toBe(false);
    dispose();
  });
  it("turns on and known when the server says so", async () => {
    token.value = "tok";
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ fixMyDay: true })));
    const { out, dispose } = mount();
    await settle();
    expect(out.known()).toBe(true);
    expect(out.switchOn()).toBe(true);
    dispose();
  });

  it("the stamp shows to a signed-out visitor, and follows the switch for a signed-in one", () => {
    expect(stampShown(null)).toBe(true);
    expect(stampShown(undefined)).toBe(false);
    expect(stampShown({ ...mapEntitlements({}), tripProgress: true })).toBe(true);
    expect(stampShown({ ...mapEntitlements({}), tripProgress: false })).toBe(false);
  });
});
