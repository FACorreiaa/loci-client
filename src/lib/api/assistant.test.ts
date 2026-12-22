// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vite-plus/test";
vi.mock("../connect-transport", () => ({ transport: {} }));
import { AssistantCapability } from "@buf/loci_loci-proto.bufbuild_es/loci/assistant/assistant_pb.js";
import { askRequest, confirmRequest, type AskParams } from "./assistant";

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const params: AskParams = {
  text: "add LX Factory",
  voice: false,
  screen: { screen: "home", entities: [] },
};

describe("askRequest", () => {
  it("says it can draw trip edits", () => {
    expect(askRequest(params).capabilities).toEqual([AssistantCapability.TRIP_EDIT]);
  });
  it("an Ask Lugarly question carries the device zone", () =>
    expect(askRequest(params).context?.timezone).toBe(zone));
});

describe("confirmRequest", () => {
  it("an Ask Lugarly confirm carries the device zone", () =>
    expect(confirmRequest("p1", 0)).toMatchObject({
      proposalId: "p1",
      optionIndex: 0,
      timezone: zone,
    }));
});
