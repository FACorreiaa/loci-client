// The app's one global toast list. Built for finished background searches;
// keep it that small — this is not a general notification center.
import { createStore } from "solid-js";

export interface Toast {
  id: string;
  title: string;
  action?: { label: string; href?: string; run?: () => void | Promise<void> };
  secondary?: { label: string; run: () => void };
  /** Dismiss itself after this many ms. Without it the toast stays until dismissed. */
  ttlMs?: number;
}

const MAX = 3;
const [toasts, setToasts] = createStore<Toast[]>([]);
export { toasts };

// One timer per timed toast. They live here, not in the Toaster, so a toast
// still expires when the page that raised it has unmounted.
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const clearTimer = (id: string) => {
  const timer = timers.get(id);
  if (timer === undefined) return;
  clearTimeout(timer);
  timers.delete(id);
};

/** Show a toast. The same id replaces its previous toast; oldest is dropped past MAX. */
export function showToast(t: Toast): void {
  clearTimer(t.id);
  setToasts((list) => {
    const i = list.findIndex((x) => x.id === t.id);
    if (i >= 0) list.splice(i, 1);
    list.push(t);
    while (list.length > MAX) {
      const dropped = list.shift();
      if (dropped) clearTimer(dropped.id);
    }
  });
  if (t.ttlMs !== undefined) {
    timers.set(
      t.id,
      setTimeout(() => dismissToast(t.id), t.ttlMs),
    );
  }
}

export function dismissToast(id: string): void {
  clearTimer(id);
  setToasts((list) => list.filter((t) => t.id !== id));
}
