/* ============================================================
   Which of a trip's comments have been read.

   The server does not say, so the device remembers, per account
   and trip, up to when Overview has shown them. On a device that
   never showed them, everyone else's comments count as new.
   ============================================================ */

import type { TripComment } from "@/lib/api/trip-comments";

type Dated = Pick<TripComment, "createdAt" | "mine">;

const key = (accountId: string, tripId: string) =>
  `loci.trip.comments-read.v1:${accountId}:${tripId}`;

/** When the newest comment shown so far was written; nothing when none was. */
export function readUpTo(accountId: string, tripId: string): string | undefined {
  try {
    return localStorage.getItem(key(accountId, tripId)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** When the newest of these was written (ISO, so the text sorts as the time does). */
export const newestComment = (comments: readonly Dated[]): string | undefined =>
  comments.reduce<string | undefined>(
    (newest, c) => (c.createdAt && (!newest || c.createdAt > newest) ? c.createdAt : newest),
    undefined,
  );

/** These are on screen: they count as read from here on. */
export function rememberRead(accountId: string | null, tripId: string, newest: string): void {
  if (!accountId || newest <= (readUpTo(accountId, tripId) ?? "")) return;
  try {
    localStorage.setItem(key(accountId, tripId), newest);
  } catch {
    // They count as new again next time; nothing is lost.
  }
}

/** How many of these somebody else wrote since. */
export const unreadCount = (comments: readonly Dated[], upTo: string | undefined): number =>
  comments.filter((c) => !c.mine && !!c.createdAt && (!upTo || c.createdAt > upTo)).length;
