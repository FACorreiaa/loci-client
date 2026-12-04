// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vite-plus/test";
vi.mock("../connect-transport", () => ({ transport: {} }));
import { AssistantCapability } from "@buf/loci_loci-proto.bufbuild_es/loci/assistant/assistant_pb.js";
import { askRequest, type AskParams } from "./assistant";

const params: AskParams = {
  text: "add LX Factory",
  voice: false,
  screen: { screen: "home", entities: [] },
};

describe("askRequest", () => {
  it("says it can draw trip edits", () => {
    expect(askRequest(params).capabilities).toEqual([AssistantCapability.TRIP_EDIT]);
  });
});
