import { describe, expect, it } from "vite-plus/test";
import { flush } from "solid-js";
import { heroPrompt, requestHeroPrompt } from "./hero-prompt";

describe("requestHeroPrompt", () => {
  it("starts empty with a zero nonce so the hero ignores the initial value", () => {
    expect(heroPrompt()).toEqual({ text: "", nonce: 0 });
  });

  it("bumps the nonce on every request, even for the same text", () => {
    requestHeroPrompt("Plan 3 days in Porto");
    flush();
    const first = heroPrompt();
    requestHeroPrompt("Plan 3 days in Porto");
    flush();
    const second = heroPrompt();
    expect(first.text).toBe("Plan 3 days in Porto");
    expect(second.nonce).toBe(first.nonce + 1);
  });

  it("counts two requests made before anything has flushed", () => {
    const before = heroPrompt().nonce;
    requestHeroPrompt("Plan 3 days in Porto");
    requestHeroPrompt("Plan 3 days in Porto");
    flush();
    expect(heroPrompt().nonce).toBe(before + 2);
  });
});
