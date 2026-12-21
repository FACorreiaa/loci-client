import { describe, expect, it } from "vite-plus/test";
import { openedFromApp } from "./from-app";

describe("openedFromApp", () => {
  it("is true only for from=app", () => {
    expect(openedFromApp("?from=app")).toBe(true);
    expect(openedFromApp("?tab=x&from=app")).toBe(true);
    expect(openedFromApp("")).toBe(false);
    expect(openedFromApp("?from=web")).toBe(false);
    expect(openedFromApp("?fromapp")).toBe(false);
  });
});
