import { describe, expect, it } from "vite-plus/test";
import { MUSE_APP_NAME } from "~/lib/muse";
import {
  ASSISTANT_EXAMPLES,
  ASSISTANT_GUIDE_URL,
  ASSISTANT_LABEL,
  ASSISTANT_SUBTITLE,
} from "./copy";

describe("Connect your AI assistant copy", () => {
  // A rename changes MUSE_APP_NAME and nothing here.
  it("names no product", () => {
    for (const line of [ASSISTANT_LABEL, ASSISTANT_SUBTITLE, ...ASSISTANT_EXAMPLES]) {
      expect(line).not.toContain(MUSE_APP_NAME);
    }
  });

  it("gives two or three examples", () => {
    expect(ASSISTANT_EXAMPLES.length).toBeGreaterThanOrEqual(2);
    expect(ASSISTANT_EXAMPLES.length).toBeLessThanOrEqual(3);
  });

  it("points at the public guide", () => {
    expect(ASSISTANT_GUIDE_URL).toBe("/mcp");
  });
});
