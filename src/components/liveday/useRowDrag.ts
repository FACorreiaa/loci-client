/* ============================================================
   Dragging a stop row with a pointer.

   The arithmetic is src/lib/liveday/drag.ts. This is the DOM
   half: it measures the rows once at the grab, moves them with
   transforms while the pointer moves, scrolls the list near its
   edges, and tells the caller only at the drop. No signal is
   written before that, so nothing re-renders mid-drag.

   A drag starts from the handle alone. The handle carries
   `touch-action: none` and captures the pointer, which is what
   lets a finger drag a row inside a list that also scrolls.
   ============================================================ */

import { autoScrollSpeed, dragOver, type DragResult } from "@/lib/liveday/drag";

export interface RowDragOptions {
  /** The element whose `[data-stop-row]` children are the rows. */
  list: () => HTMLElement | undefined;
  /** The box that scrolls the list. */
  scroller: () => HTMLElement | undefined;
  /** Where a row can be dropped instead of in the list (the other days' tabs). */
  targets: () => HTMLElement[];
  /** Marked `data-dragging` for the length of a drag, for styles outside the list. */
  root: () => HTMLElement | undefined;
  enabled: () => boolean;
  /** Dropped in the list. `to` may equal `from`. Rows are back in place when this runs. */
  onDrop: (from: number, to: number) => void;
  /** Dropped on one of `targets`. */
  onDropOnTarget: (from: number, target: HTMLElement) => void;
}

const SETTLE_MS = 150;

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useRowDrag(o: RowDragOptions) {
  let live:
    | {
        handle: HTMLElement;
        pointerId: number;
        rows: HTMLElement[];
        heights: number[];
        gap: number;
        from: number;
        startY: number;
        startScroll: number;
        x: number;
        y: number;
        result: DragResult;
        frame: number;
        lastFrame: number;
        over?: HTMLElement;
      }
    | undefined;

  const place = () => {
    if (!live) return;
    const scroller = o.scroller();
    const offset = live.y - live.startY + ((scroller?.scrollTop ?? 0) - live.startScroll);
    live.result = dragOver({ heights: live.heights, gap: live.gap, from: live.from, offset });
    live.rows.forEach((row, i) => {
      row.style.transform = `translate3d(0, ${live!.result.shifts[i]}px, 0)`;
    });

    // The pointer is captured by the handle, so the tabs get no events: test by rectangle.
    const over = o.targets().find((el) => {
      const r = el.getBoundingClientRect();
      return live!.x >= r.left && live!.x <= r.right && live!.y >= r.top && live!.y <= r.bottom;
    });
    if (over !== live.over) {
      live.over?.removeAttribute("data-drop-hover");
      over?.setAttribute("data-drop-hover", "");
      live.over = over;
    }
  };

  const tick = (now: number) => {
    if (!live) return;
    const scroller = o.scroller();
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      const speed = autoScrollSpeed({
        pointerY: live.y,
        top: box.top,
        bottom: box.bottom,
        scrollTop: scroller.scrollTop,
        maxScrollTop: scroller.scrollHeight - scroller.clientHeight,
      });
      if (speed !== 0) {
        scroller.scrollTop += (speed * Math.min(64, now - live.lastFrame)) / 1000;
        place();
      }
    }
    live.lastFrame = now;
    live.frame = requestAnimationFrame(tick);
  };

  const onMove = (e: PointerEvent) => {
    if (!live || e.pointerId !== live.pointerId) return;
    live.x = e.clientX;
    live.y = e.clientY;
    place();
  };

  /** Puts every row back where the document has it and forgets the drag. */
  const release = () => {
    if (!live) return undefined;
    const was = live;
    live = undefined;
    cancelAnimationFrame(was.frame);
    was.handle.removeEventListener("pointermove", onMove);
    was.handle.removeEventListener("pointerup", onUp);
    was.handle.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
    try {
      was.handle.releasePointerCapture(was.pointerId);
    } catch {
      // Already released by the browser.
    }
    was.over?.removeAttribute("data-drop-hover");
    // Off first, so the rows snap home instead of animating back under the new order.
    o.list()?.removeAttribute("data-dragging");
    o.root()?.removeAttribute("data-dragging");
    for (const row of was.rows) {
      row.style.transform = "";
      row.removeAttribute("data-dragging");
      row.removeAttribute("data-settling");
    }
    return was;
  };

  function onUp(e: PointerEvent) {
    if (!live || e.pointerId !== live.pointerId) return;
    live.x = e.clientX;
    live.y = e.clientY;
    place();
    const { over, from, result, rows } = live;
    if (over) {
      release();
      o.onDropOnTarget(from, over);
      return;
    }
    const finish = () => {
      if (!release()) return;
      o.onDrop(from, result.target);
    };
    if (reducedMotion() || result.target === from) {
      finish();
      return;
    }
    // The row glides the last few pixels into its slot, then the order is written.
    cancelAnimationFrame(live.frame);
    const row = rows[from];
    row.setAttribute("data-settling", "");
    row.style.transform = `translate3d(0, ${result.settle}px, 0)`;
    setTimeout(finish, SETTLE_MS);
  }

  function onCancel() {
    release();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    release();
  }

  /** Bind to the handle's `pointerdown`. `index` is the row's place in the list now. */
  const start = (e: PointerEvent, index: number) => {
    const list = o.list();
    if (live || !list || !o.enabled()) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const handle = e.currentTarget as HTMLElement;
    const rows = [...list.querySelectorAll<HTMLElement>(":scope > [data-stop-row]")];
    if (index < 0 || index >= rows.length || rows.length < 1) return;
    // No text selection, no scroll, no long-press menu.
    e.preventDefault();

    const boxes = rows.map((r) => r.getBoundingClientRect());
    const gap = boxes.length > 1 ? Math.max(0, boxes[1].top - boxes[0].bottom) : 0;
    live = {
      handle,
      pointerId: e.pointerId,
      rows,
      heights: boxes.map((b) => b.height),
      gap,
      from: index,
      startY: e.clientY,
      startScroll: o.scroller()?.scrollTop ?? 0,
      x: e.clientX,
      y: e.clientY,
      result: { target: index, shifts: rows.map(() => 0), settle: 0 },
      frame: 0,
      lastFrame: performance.now(),
    };
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      // A synthetic pointer (tests) cannot be captured; the listeners below still work.
    }
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    rows[index].setAttribute("data-dragging", "");
    list.setAttribute("data-dragging", "");
    o.root()?.setAttribute("data-dragging", "");
    live.frame = requestAnimationFrame(tick);
  };

  return { start, cancel: release, active: () => live !== undefined };
}
