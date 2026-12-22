// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({ pathname: "/trips", search: "" }),
  useLinkState: () => ({ active: () => false }),
}));
vi.mock("~/contexts/AuthContext", () => ({
  useAuth: () => ({
    isAuthenticated: () => true,
    isLoading: () => false,
    user: () => ({ display_name: "Ana" }),
    logout: () => {},
  }),
}));
vi.mock("~/components/ProPlanBadge", () => ({ default: () => null }));
vi.mock("~/components/ThemeSelector", () => ({ default: () => null }));
vi.mock("~/components/social/FriendRequestBadge", () => ({ default: () => null }));
vi.mock("~/components/field/ReportTimezone", () => ({ default: () => null }));

import Footer from "./Footer";
import Nav from "./Nav";

let dispose = () => {};
const mount = (ui: () => unknown) => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const off = render(ui as never, host);
  dispose = () => {
    off();
    host.remove();
  };
  return host;
};
afterEach(() => dispose());

const X = 'a[href="https://x.com/fatc88"]';

describe("top menu", () => {
  it("keeps the seven journey links, each named", () => {
    const bar = mount(() => <Nav />).querySelector("nav")!;
    const names = [...bar.querySelectorAll("a.jb-tab")].map((a) => a.textContent?.trim());
    expect(names).toEqual([
      "Discover",
      "Compare",
      "Local food",
      "Nearby",
      "Trips",
      "Calendar",
      "Ask Lugarly",
    ]);
  });

  it("names the account in its menu, not in the bar", async () => {
    const host = mount(() => <Nav />);
    const button = host.querySelector<HTMLElement>('button[aria-label="Account menu, Ana"]')!;
    expect(button.textContent?.trim()).toBe("A");
    button.click();
    await vi.waitFor(() => expect(button.nextElementSibling?.textContent).toContain("Ana"));
  });

  it("shows Connect your agent as a named icon and leaves X to the footer", () => {
    const host = mount(() => <Nav />);
    const agent = host.querySelector('a[href="/mcp"]')!;
    expect(agent.getAttribute("aria-label")).toBe("Connect your agent");
    expect(agent.textContent?.trim()).toBe("");
    expect(host.querySelector(X)).toBeNull();
  });
});

describe("footer", () => {
  it("links the X profile in a new tab", () => {
    const link = mount(() => <Footer />).querySelector(X)!;
    expect(link.textContent?.trim()).toBe("Fernando on X");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
});
