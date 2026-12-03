/* ============================================================
   The arithmetic of dragging a row in a vertical list.

   Rows may differ in height. Everything is measured against
   where the rows were when the drag began, so moving the others
   aside with transforms never feeds back into the answer.
   No DOM: heights and the pointer go in, numbers come out.
   ============================================================ */

export interface DragInput {
  /** Each row's height in pixels, in list order. */
  heights: readonly number[];
  /** Space between rows. */
  gap?: number;
  /** The index of the row being dragged. */
  from: number;
  /** How far the pointer has travelled down since the grab (negative is up), scroll included. */
  offset: number;
}

export interface DragResult {
  /** The index the row would have if dropped now. */
  target: number;
  /** A vertical translate for every row; the dragged row's follows the pointer. */
  shifts: number[];
  /** The translate that puts the dragged row exactly in its new slot, for the drop animation. */
  settle: number;
}

/**
 * Where a dragged row would land and how every row moves meanwhile. The
 * dragged row takes another row's place once its leading edge passes that
 * row's middle, which feels the same for short and tall rows. It cannot be
 * dragged out past either end of the list.
 */
export function dragOver(input: DragInput): DragResult {
  const { heights, from } = input;
  const gap = input.gap ?? 0;
  const shifts = heights.map(() => 0);
  if (!Number.isInteger(from) || from < 0 || from >= heights.length) {
    return { target: Math.max(0, Math.min(from, heights.length - 1)), shifts, settle: 0 };
  }

  const tops: number[] = [];
  let y = 0;
  for (const h of heights) {
    tops.push(y);
    y += h + gap;
  }
  const listEnd = y - gap;
  const own = heights[from];
  const top = Math.max(0, Math.min(tops[from] + input.offset, listEnd - own));
  const middle = (i: number) => tops[i] + heights[i] / 2;

  let target = from;
  while (target < heights.length - 1 && top + own > middle(target + 1)) target++;
  if (target === from) {
    while (target > 0 && top < middle(target - 1)) target--;
  }

  let settle = 0;
  for (let i = from + 1; i <= target; i++) {
    shifts[i] = -(own + gap);
    settle += heights[i] + gap;
  }
  for (let i = target; i < from; i++) {
    shifts[i] = own + gap;
    settle -= heights[i] + gap;
  }
  shifts[from] = top - tops[from];
  return { target, shifts, settle };
}

/** The list with one item moved; the same list when nothing moves. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export interface AutoScrollInput {
  /** The pointer, and the scrolling box's top and bottom, in the same coordinates. */
  pointerY: number;
  top: number;
  bottom: number;
  /** When given, scrolling stops at the ends instead of pushing against them. */
  scrollTop?: number;
  maxScrollTop?: number;
  /** How close to an edge the pointer must be. */
  edge?: number;
  /** Pixels per second at the edge itself and beyond. */
  maxSpeed?: number;
}

export const AUTO_SCROLL_EDGE = 56;
export const AUTO_SCROLL_MAX_SPEED = 900;

/**
 * How fast to scroll while dragging near an edge, in pixels per second:
 * negative is up, 0 is not at all. Faster the deeper the pointer is in the
 * edge zone.
 */
export function autoScrollSpeed(input: AutoScrollInput): number {
  const edge = input.edge ?? AUTO_SCROLL_EDGE;
  const maxSpeed = input.maxSpeed ?? AUTO_SCROLL_MAX_SPEED;
  if (edge <= 0 || input.bottom <= input.top) return 0;

  const intoTop = input.top + edge - input.pointerY;
  if (intoTop > 0) {
    if (input.scrollTop !== undefined && input.scrollTop <= 0) return 0;
    return -maxSpeed * Math.min(1, intoTop / edge);
  }
  const intoBottom = input.pointerY - (input.bottom - edge);
  if (intoBottom > 0) {
    const atEnd =
      input.scrollTop !== undefined &&
      input.maxScrollTop !== undefined &&
      input.scrollTop >= input.maxScrollTop;
    return atEnd ? 0 : maxSpeed * Math.min(1, intoBottom / edge);
  }
  return 0;
}
