// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const h = vi.hoisted(() => ({ signedIn: true }));

vi.mock("~/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: () => h.signedIn }),
}));
// Head tags need a MetaProvider; the page body is what is under test.
vi.mock("@solidjs/meta", () => ({ Link: () => null, Title: () => null, Meta: () => null }));

import { MCP_ENDPOINT } from "~/lib/mcp-endpoint";
import { museMessage } from "~/lib/muse";
import McpPage from "./mcp";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
  h.signedIn = true;
  window.history.replaceState(null, "", "/mcp");
});

function mount() {
  const root = document.createElement("div");
  document.body.appendChild(root);
  dispose = render(() => <McpPage />, root);
  return root;
}

describe("/mcp guide", () => {
  it("sends a signed-in reader to Settings → Connect your AI assistant", () => {
    const root = mount();
    const cta = Array.from(root.querySelectorAll("a")).find((a) =>
      a.textContent?.includes("Create a key"),
    );
    expect(cta?.getAttribute("href")).toBe("/settings?tab=connections");
    expect(root.textContent).toContain("Settings → Connect your AI assistant");
    expect(root.textContent).not.toContain("API Keys");
  });

  it("sends a signed-out reader to sign up", () => {
    h.signedIn = false;
    const root = mount();
    expect(root.querySelector('a[href="/auth/signup"]')).not.toBeNull();
  });

  it("lists the status tool", () => {
    const root = mount();
    const names = Array.from(root.querySelectorAll("code")).map((c) => c.textContent);
    expect(names).toContain("status");
  });

  it("shows the Muse message, which carries no key", () => {
    const root = mount();
    expect(root.textContent).toContain("Connect Muse");
    expect(root.textContent).toContain(museMessage(MCP_ENDPOINT));
    expect(root.textContent).toContain("secure credential prompt");
    expect(root.textContent).not.toContain("loci_sk_");
  });

  it("gives any MCP client the URL and the Bearer header", () => {
    const root = mount();
    expect(root.textContent).toContain("Any MCP client");
    expect(root.textContent).toContain(`Endpoint:  ${MCP_ENDPOINT}`);
    expect(root.textContent).toContain("Authorization: Bearer <your-api-key>");
  });

  // Loci has no OAuth: nothing here may suggest signing in from the agent.
  it("offers no sign-in flow for agents", () => {
    const root = mount();
    expect(root.textContent?.toLowerCase()).not.toContain("oauth");
  });

  // Pro is not on sale and every tool is free, so nothing here may name a plan.
  it.each(["/mcp", "/mcp?from=app"])("offers no plan to buy at %s", (url) => {
    window.history.replaceState(null, "", url);
    const root = mount();
    expect(root.querySelector('a[href="/pricing"]')).toBeNull();
    expect(root.textContent).toContain("Every tool works with a free account");
    expect(root.textContent).not.toMatch(/\bPro\b/);
  });
});
