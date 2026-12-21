// Trip progress: what a trip's owner has walked, over GamificationService.
// Plain async calls and one query; the switch is `Entitlements.tripProgress`.
import { useQueryClient } from "@tanstack/solid-query";
import { createClient } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import {
  CompleteTripDayRequestSchema,
  GamificationService,
  GetTripProgressRequestSchema,
  MarkSeenStopsRequestSchema,
  type CompleteTripDayRequest,
  type MarkSeenStopsRequest,
} from "@buf/loci_loci-proto.bufbuild_es/loci/gamification/gamification_pb.js";
import { transport } from "../connect-transport";
import { useAppQuery } from "./authed-query";
import {
  mapAchievement,
  mapSummary,
  type Achievement,
  type AchievementSummary,
} from "./achievements";
import { noteTripProgressOff } from "./entitlements";
import { tripKeys } from "./trips";

const client = createClient(GamificationService, transport);

const CALL_TIMEOUT_MS = 30_000;

const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export interface SeenBefore {
  stopId: string;
  visitedAt?: string;
}
export interface TripProgressExtras {
  seenBefore: SeenBefore[];
  earned: AchievementSummary[];
}
export interface MarkSeenResult {
  markedStopIds: string[];
  daysFinished: number;
  tripFinished: boolean;
  everyStop: boolean;
  unlocked: Achievement[];
}
export interface CompleteDayResult {
  tripCompleted: boolean;
  points: number;
  unlocked: Achievement[];
}

export const markSeenRequest = (i: { tripId: string; stopIds: string[] }): MarkSeenStopsRequest =>
  create(MarkSeenStopsRequestSchema, {
    tripId: i.tripId,
    stopIds: i.stopIds,
    timezone: timezone(),
  });

export const completeDayRequest = (i: {
  tripId: string;
  dayId: string;
  stopsDone: number;
}): CompleteTripDayRequest =>
  create(CompleteTripDayRequestSchema, {
    tripId: i.tripId,
    dayId: i.dayId,
    stopsDone: i.stopsDone,
    timezone: timezone(),
  });

export const tripProgressApi = {
  async get(tripId: string): Promise<TripProgressExtras> {
    const res = await client.getTripProgress(create(GetTripProgressRequestSchema, { tripId }));
    return {
      seenBefore: res.seenBefore.map((s) => ({
        stopId: s.stopId,
        visitedAt: s.visitedAt ? timestampDate(s.visitedAt).toISOString() : undefined,
      })),
      earned: res.earned.map(mapSummary),
    };
  },
  async markSeen(i: { tripId: string; stopIds: string[] }): Promise<MarkSeenResult> {
    const res = await client.markSeenStops(markSeenRequest(i), {
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    return {
      markedStopIds: res.markedStopIds,
      daysFinished: res.daysFinished,
      tripFinished: res.tripFinished,
      everyStop: res.everyStop,
      unlocked: res.unlocked.map(mapAchievement),
    };
  },
  async completeDay(i: {
    tripId: string;
    dayId: string;
    stopsDone: number;
  }): Promise<CompleteDayResult> {
    const res = await client.completeTripDay(completeDayRequest(i), {
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    return {
      tripCompleted: res.tripCompleted,
      points: res.pointsAwarded,
      unlocked: res.unlocked.map(mapAchievement),
    };
  },
};

/** Owner only. `enabled` is the caller's "switch on and mine". */
export function useTripProgressExtras(tripId: () => string | undefined, enabled: () => boolean) {
  const queryClient = useQueryClient();
  return useAppQuery(() => {
    const id = tripId();
    return {
      queryKey: tripKeys.progress(id ?? ""),
      enabled: enabled() && !!id,
      staleTime: 60_000,
      retry: false,
      queryFn: async (): Promise<TripProgressExtras> => {
        try {
          return await tripProgressApi.get(id!);
        } catch (err) {
          noteTripProgressOff(queryClient, err);
          throw err;
        }
      },
    };
  });
}
