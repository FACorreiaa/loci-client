import { describe, expect, it, vi } from "vite-plus/test";
import { isOAuthReply, oauthOrigins, postToOpener } from "./oauth-origins";

const popup = {} as Window;
const data = { type: "oauth-callback", code: "c" };

describe("OAuth between the site's addresses", () => {
  it("accepts the lociai.fyi popup on a page opened at lugarly.com", () => {
    const event = { origin: "https://lociai.fyi", source: popup, data };
    expect(isOAuthReply(event, popup, "https://lugarly.com")).toBe(true);
    expect(isOAuthReply(event, popup, "https://www.lugarly.com")).toBe(true);
    expect(isOAuthReply(event, popup, "https://lociai.fyi")).toBe(true);
  });

  it("refuses another site, another window and another message", () => {
    const own = "https://lugarly.com";
    const ok = { origin: "https://lociai.fyi", source: popup, data };
    expect(isOAuthReply({ ...ok, origin: "https://lociai.fyi.evil.example" }, popup, own)).toBe(
      false,
    );
    expect(isOAuthReply({ ...ok, source: {} as Window }, popup, own)).toBe(false);
    expect(isOAuthReply({ ...ok, data: { type: "other" } }, popup, own)).toBe(false);
  });

  it("sends the code only to our own addresses, never to any origin", () => {
    const postMessage = vi.fn();
    postToOpener({ postMessage }, data, "https://lociai.fyi");
    const targets = postMessage.mock.calls.map((call) => call[1]);
    expect(targets).toContain("https://lugarly.com");
    expect(targets).toContain("https://lociai.fyi");
    expect(targets).not.toContain("*");
    expect(targets).toHaveLength(4);
  });

  it("stays on its own origin in local development", () => {
    expect(oauthOrigins("http://localhost:3000")).toEqual(["http://localhost:3000"]);
  });
});
