// Who sees the Fix my day chips, and on which day. Pure: no store, no network.
import type { Trip } from "~/lib/api/trips";
import { todayOf } from "~/lib/dashboard/today";

/** The owner fixes the day; a co-planner suggests a fix. A viewer gets no chips. */
export type FixRole = "owner" | "co_planner";

/** The owner test is `dayAccessOf`'s: no owner set, and an owner (or no) role. */
export function fixRole(trip: Pick<Trip, "owner" | "viewerRole">): FixRole | undefined {
  if (!trip.owner && (trip.viewerRole ?? "owner") === "owner") return "owner";
  if (trip.viewerRole === "co_planner") return "co_planner";
  return undefined;
}

/** `dayId` is today's day on the trip, by the device's calendar, and not a travel day. */
export function isFixDay(trip: Trip, dayId: string, now: Date): boolean {
  const day = todayOf(trip, now)?.day;
  return day?.id === dayId && !day.travelDay;
}

/** The chips' role on this day, or undefined when the day gets no chips. */
export function fixChipsFor(trip: Trip, dayId: string, now: Date): FixRole | undefined {
  return isFixDay(trip, dayId, now) ? fixRole(trip) : undefined;
}
