// @vitest-environment happy-dom
//
// useUserProfileQuery is mounted app-wide and outlives a sign-out. Signed
// out, it must not run at all: its queryFn throws "Not authenticated".

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createComponent, createEffect, createSignal } from "solid-js";
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";

const [signedIn, setSignedIn] = createSignal(false);
const getUserProfile = vi.fn(async () => ({
  profile: { badges: [], email: "a@b.c", id: "u1", interests: [], isActive: true },
}));

vi.mock("~/contexts/AuthContext", () => ({
  useAuth: () => ({ authReady: () => true, isAuthenticated: signedIn }),
}));
vi.mock("../connect-transport", () => ({ transport: {} }));
vi.mock("@connectrpc/connect", async (original) => ({
  ...(await original<typeof import("@connectrpc/connect")>()),
  createClient: () => ({ getUserProfile }),
}));

const { useUserProfileQuery } = await import("./user");

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

let dispose: (() => void) | undefined;
beforeEach(() => {
  getUserProfile.mockClear();
  localStorage.clear();
  sessionStorage.clear();
  setSignedIn(false);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
});

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const seen: Array<{ email?: string; fetchStatus: string; isError: boolean }> = [];
  const Probe = () => {
    const query = useUserProfileQuery();
    createEffect(
      () => ({ email: query.data?.email, fetchStatus: query.fetchStatus, isError: query.isError }),
      (value) => {
        seen.push(value);
      },
    );
    return null;
  };
  dispose = render(
    () =>
      createComponent(QueryClientProvider, {
        client,
        get children() {
          return createComponent(Probe, {});
        },
      }),
    document.createElement("div"),
  );
  return { client, last: () => seen[seen.length - 1] };
}

describe("useUserProfileQuery", () => {
  it("does not run, and is not an error, when signed out", async () => {
    const { last } = mount();
    await tick();
    expect(getUserProfile).not.toHaveBeenCalled();
    expect(last()).toEqual({ email: undefined, fetchStatus: "idle", isError: false });
  });

  it("runs once signed in, and stops refetching after a sign-out", async () => {
    const { client, last } = mount();
    await tick();

    localStorage.setItem("access_token", "t");
    setSignedIn(true);
    await tick();
    expect(getUserProfile).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ email: "a@b.c", isError: false });

    // Sign out: the token goes, then the user. A refetch trigger after that
    // (window focus, an invalidation) must not reach the queryFn.
    localStorage.clear();
    setSignedIn(false);
    await tick();
    await client.invalidateQueries({ queryKey: ["userProfile", "rpc"] });
    await tick();
    expect(getUserProfile).toHaveBeenCalledTimes(1);
    expect(last()).toMatchObject({ isError: false });
  });
});
