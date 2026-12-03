/* ============================================================
   Done and skipped stops fold away; the traveller drags only
   what is left. The server still wants the whole day's order.

   Pure: the day's order and a move among the open stops go in,
   the whole day's new order comes out.
   ============================================================ */

import { moveItem } from "./drag";

/**
 * The whole day's order after the open stop at `from` (its place among the
 * open stops) is moved to `to` (the same count). The moved stop goes right
 * after the open stop that now precedes it, or right before the one that now
 * follows it when it has become the first. Every other stop, folded ones
 * included, keeps its place relative to its neighbours.
 *
 * Answers the same order when nothing moves.
 */
export function orderAfterOpenMove(
  full: readonly string[],
  isOpen: (id: string) => boolean,
  from: number,
  to: number,
): string[] {
  const open = full.filter(isOpen);
  if (from === to || from < 0 || to < 0 || from >= open.length || to >= open.length) {
    return [...full];
  }
  const moved = open[from];
  const openNow = moveItem(open, from, to);
  const rest = full.filter((id) => id !== moved);
  const before = openNow[to - 1];
  const at = before === undefined ? rest.indexOf(openNow[to + 1]) : rest.indexOf(before) + 1;
  rest.splice(at, 0, moved);
  return rest;
}

/**
 * What the header says under "Day done": "All 6 stops done", or the counts
 * when some were skipped ("5 done, 1 skipped").
 */
export function doneSummary(statuses: readonly ("open" | "done" | "skipped")[]): string {
  const all = statuses.length;
  const skipped = statuses.filter((s) => s === "skipped").length;
  const noun = all === 1 ? "stop" : "stops";
  if (skipped === 0) return all === 1 ? "The stop is done" : `All ${all} ${noun} done`;
  if (skipped === all) return all === 1 ? "The stop was skipped" : `All ${all} ${noun} skipped`;
  return `${all - skipped} of ${all} done, ${skipped} skipped`;
}

/** "1 done", "2 done, 1 skipped": what the folded line says. Nothing when nothing is folded. */
export function foldSummary(statuses: readonly ("open" | "done" | "skipped")[]): string {
  const done = statuses.filter((s) => s === "done").length;
  const skipped = statuses.filter((s) => s === "skipped").length;
  return [done > 0 ? `${done} done` : "", skipped > 0 ? `${skipped} skipped` : ""]
    .filter(Boolean)
    .join(", ");
}
