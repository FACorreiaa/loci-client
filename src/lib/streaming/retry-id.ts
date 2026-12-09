// "Try again" sends the same request id, so the server can replay a trip edit
// it already applied instead of applying it twice. A new message gets a new id.
//
// One `createRetryIds()` per chat surface, never a shared one, and every key
// built with `retryKey`: a failed "add a cafe" on one trip must not hand its
// id to the same words about another trip, or the server would replay the
// first trip's edit.

import { newRequestId } from "../streaming-service";

/** How long a failed send's id stays available to "Try again". */
export const RETRY_ID_TTL_MS = 300_000;

/** The key a send is remembered by: its trip and its trimmed words. */
export const retryKey = (text: string, tripId?: string): string =>
  `${tripId ?? ""}\n${text.trim()}`;

export function createRetryIds(ttlMs: number = RETRY_ID_TTL_MS): {
  idFor(key: string): string;
  failed(key: string): void;
  settled(key: string): void;
} {
  // The id last given for each key, and when its send failed, if it did.
  const last = new Map<string, { id: string; failedAt?: number }>();
  return {
    /** A new id, or the one last given for `key` when that send failed recently. */
    idFor(key) {
      const entry = last.get(key);
      if (entry?.failedAt !== undefined && Date.now() - entry.failedAt < ttlMs) return entry.id;
      const id = newRequestId();
      last.set(key, { id });
      return id;
    },
    /** The send with the id last given for `key` failed: "Try again" reuses it. */
    failed(key) {
      const entry = last.get(key);
      if (entry) entry.failedAt = Date.now();
    },
    /** The send for `key` ended for good: the next one gets a new id. */
    settled(key) {
      last.delete(key);
    },
  };
}
