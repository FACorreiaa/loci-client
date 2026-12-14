// Which stops to highlight on a trip page after an edit, per trip. Entries
// expire on their own, so a highlight never outlives the moment it marks.
import { createStore } from "solid-js";

export const HIGHLIGHT_TTL_MS = 600_000;

export interface EditHighlights {
  added: Set<string>;
  changed: Set<string>;
  version: bigint;
}

const [highlights, setHighlights] = createStore<Record<string, EditHighlights | undefined>>({});

// One timer per trip, kept here so an entry expires after its page has unmounted.
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const clearTimer = (tripId: string) => {
  const timer = timers.get(tripId);
  if (timer === undefined) return;
  clearTimeout(timer);
  timers.delete(tripId);
};

/** Replace a trip's highlights and restart its expiry. */
export function setEditHighlights(
  tripId: string,
  h: { added: string[]; changed: string[]; version: bigint },
): void {
  clearTimer(tripId);
  setHighlights((s) => {
    s[tripId] = { added: new Set(h.added), changed: new Set(h.changed), version: h.version };
  });
  timers.set(
    tripId,
    setTimeout(() => clearEditHighlights(tripId), HIGHLIGHT_TTL_MS),
  );
}

/** Reactive read. */
export function editHighlights(tripId: string): EditHighlights | undefined {
  return highlights[tripId];
}

/** Reactive read of one stop's mark; `added` wins over `changed`. */
export function highlightOf(tripId: string, stopId: string): "added" | "changed" | undefined {
  const h = highlights[tripId];
  if (!h) return undefined;
  if (h.added.has(stopId)) return "added";
  return h.changed.has(stopId) ? "changed" : undefined;
}

export function clearEditHighlights(tripId: string): void {
  clearTimer(tripId);
  setHighlights((s) => {
    delete s[tripId];
  });
}
