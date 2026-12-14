// "Fix my day" (TripService.FixDay).
//
// A plain async call, like `setStopLocked`: no `useMutation`, so there is no
// same-frame hold (see authed-query.ts). A position read at a chip tap goes
// only into this request. Nothing here logs a request or an error object.
import { create } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";
import {
  FixDayRequestSchema,
  FixReason,
  TripService,
  type FixDayRequest,
  type FixDayResponse,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { transport } from "../connect-transport";
import { guessTimezone } from "../locale";

export type FixChip = "running_late" | "raining" | "closed" | "cut_one";

export interface FixDayInput {
  tripId: string;
  dayId: string;
  chip: FixChip;
  stopId?: string;
  position?: { latitude: number; longitude: number };
  baseVersion: bigint;
  requestId: string;
}

const tripClient = createClient(TripService, transport);

const REASONS: Record<FixChip, FixReason> = {
  closed: FixReason.CLOSED,
  cut_one: FixReason.CUT_ONE,
  raining: FixReason.RAINING,
  running_late: FixReason.RUNNING_LATE,
};

export function fixReasonOf(chip: FixChip): FixReason {
  return REASONS[chip];
}

/**
 * The stop to send: only for "closed", and never an empty string, which the
 * server rejects.
 */
export function fixStopId(chip: FixChip, stopId: string | undefined): string | undefined {
  return chip === "closed" && stopId ? stopId : undefined;
}

export function fixDayRequest(i: FixDayInput): FixDayRequest {
  return create(FixDayRequestSchema, {
    tripId: i.tripId,
    dayId: i.dayId,
    reason: fixReasonOf(i.chip),
    stopId: fixStopId(i.chip, i.stopId),
    latitude: i.position?.latitude,
    longitude: i.position?.longitude,
    timezone: guessTimezone(),
    baseVersion: i.baseVersion,
    requestId: i.requestId,
  });
}

export const fixDayApi = {
  fixDay(i: FixDayInput): Promise<FixDayResponse> {
    return tripClient.fixDay(fixDayRequest(i));
  },
};
