// Pins the generated proto build that carries the trip-edit types.
import { create } from "@bufbuild/protobuf";
import { AssistantCapability } from "@buf/loci_loci-proto.bufbuild_es/loci/assistant/assistant_pb.js";
import {
  ChatIntent,
  ClientCapability,
  StreamEventType,
  TripEditPayloadSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { GetInteractionHistoryRequestSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/recents/recents_pb.js";
import { describe, expect, it } from "vite-plus/test";

describe("proto build", () => {
  it("is the v5.60.0 build", () => {
    expect(ClientCapability.TRIP_EDIT).toBe(2);
    expect(ChatIntent.SEARCH).toBe(2);
    expect(StreamEventType.TRIP_EDIT).toBe(18);
    expect(StreamEventType.TRIP_PICK).toBe(19);
    expect(AssistantCapability.TRIP_EDIT).toBe(1);
    expect(
      create(GetInteractionHistoryRequestSchema, { includeTripEdits: true }).includeTripEdits,
    ).toBe(true);
    expect(
      create(TripEditPayloadSchema, { priorVersion: 3n, appliedVersion: 4n }).appliedVersion,
    ).toBe(4n);
  });
});
