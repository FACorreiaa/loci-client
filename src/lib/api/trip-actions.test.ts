import { describe, expect, it, vi } from "vite-plus/test";
vi.mock("@/lib/api", () => ({ chatService: {} }));
import { applyRequest } from "./trip-actions";

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

describe("applyRequest", () => {
  it("a card confirm carries the device zone", () =>
    expect(applyRequest("p1", undefined, 3n)).toMatchObject({
      proposalId: "p1",
      baseVersion: 3n,
      timezone: zone,
    }));
});
