// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const h = vi.hoisted(() => ({ signedIn: false, plan: undefined as string | undefined }));

vi.mock("~/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: () => h.signedIn }),
}));
vi.mock("~/lib/api/billing", () => ({
  useUserSubscription: () => ({ data: h.plan ? { plan: h.plan } : undefined }),
}));
// Head tags need a MetaProvider; the page body is what is under test.
vi.mock("@solidjs/meta", () => ({ Link: () => null, Title: () => null, Meta: () => null }));

import Pricing from "./pricing";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
  h.signedIn = false;
  h.plan = undefined;
});

function mount() {
  const root = document.createElement("div");
  document.body.appendChild(root);
  dispose = render(() => <Pricing />, root);
  return root;
}

describe("/pricing", () => {
  it("offers nothing to buy", () => {
    const root = mount();
    expect(root.textContent).not.toMatch(/\$\s?[1-9]|9\.99|99\.90|money-back|\bPro\b/);
    expect(root.querySelector("button")).toBeNull();
    expect(root.querySelector('a[href="/auth/signup"]')).not.toBeNull();
  });

  it("sends a signed-in reader to planning", () => {
    h.signedIn = true;
    h.plan = "free";
    const root = mount();
    expect(root.querySelector('a[href="/chat"]')).not.toBeNull();
    expect(root.querySelector('a[href="/billing"]')).toBeNull();
  });

  it("still lets a Pro account manage billing", () => {
    h.signedIn = true;
    h.plan = "premium_annual";
    const root = mount();
    expect(root.querySelector('a[href="/billing"]')).not.toBeNull();
  });
});
