import { describe, expect, it } from "vite-plus/test";
import { autoScrollSpeed, dragOver, moveItem } from "./drag";

const EVEN = [50, 50, 50, 50];

describe("dragOver", () => {
  it("leaves everything in place until the row passes a neighbour's middle", () => {
    const r = dragOver({ heights: EVEN, from: 1, offset: 20 });
    expect(r.target).toBe(1);
    expect(r.shifts).toEqual([0, 20, 0, 0]);
    expect(r.settle).toBe(0);
  });

  it("takes the next row's place once its bottom edge passes that row's middle", () => {
    // Row 1 spans 50..100; row 2's middle is 125, so 26 px down crosses it.
    const r = dragOver({ heights: EVEN, from: 1, offset: 26 });
    expect(r.target).toBe(2);
    expect(r.shifts).toEqual([0, 26, -50, 0]);
    expect(r.settle).toBe(50);
  });

  it("moves several rows aside on a long drag down", () => {
    const r = dragOver({ heights: EVEN, from: 0, offset: 130 });
    expect(r.target).toBe(3);
    expect(r.shifts).toEqual([130, -50, -50, -50]);
    expect(r.settle).toBe(150);
  });

  it("moves rows down when dragging up", () => {
    // Row 2 starts at 100; row 1's middle is 75, row 0's is 25.
    const one = dragOver({ heights: EVEN, from: 2, offset: -26 });
    expect(one.target).toBe(1);
    expect(one.shifts).toEqual([0, 50, -26, 0]);
    expect(one.settle).toBe(-50);

    const two = dragOver({ heights: EVEN, from: 2, offset: -80 });
    expect(two.target).toBe(0);
    expect(two.shifts).toEqual([50, 50, -80, 0]);
    expect(two.settle).toBe(-100);
  });

  it("works with rows of different heights and a gap", () => {
    // Tops: 0, 48, 176, 224 (heights 40, 120, 40, 40 with a gap of 8).
    const heights = [40, 120, 40, 40];
    // The short first row must travel until its bottom passes the tall row's middle (108).
    expect(dragOver({ heights, gap: 8, from: 0, offset: 60 }).target).toBe(0);
    const r = dragOver({ heights, gap: 8, from: 0, offset: 70 });
    expect(r.target).toBe(1);
    expect(r.shifts).toEqual([70, -48, 0, 0]);
    expect(r.settle).toBe(128);

    // The tall row dragged down past both short ones.
    const tall = dragOver({ heights, gap: 8, from: 1, offset: 90 });
    expect(tall.target).toBe(3);
    expect(tall.shifts).toEqual([0, 90, -128, -128]);
    expect(tall.settle).toBe(96);
  });

  it("cannot be dragged past either end of the list", () => {
    const down = dragOver({ heights: EVEN, from: 1, offset: 5000 });
    expect(down.target).toBe(3);
    expect(down.shifts[1]).toBe(100);
    const up = dragOver({ heights: EVEN, from: 1, offset: -5000 });
    expect(up.target).toBe(0);
    expect(up.shifts[1]).toBe(-50);
  });

  it("copes with a single row, an empty list and a bad index", () => {
    expect(dragOver({ heights: [50], from: 0, offset: 40 })).toEqual({
      target: 0,
      shifts: [0],
      settle: 0,
    });
    expect(dragOver({ heights: [], from: 0, offset: 40 }).shifts).toEqual([]);
    expect(dragOver({ heights: EVEN, from: 9, offset: 40 })).toEqual({
      target: 3,
      shifts: [0, 0, 0, 0],
      settle: 0,
    });
  });
});

describe("moveItem", () => {
  it("moves one item and leaves the original list alone", () => {
    const list = ["a", "b", "c", "d"];
    expect(moveItem(list, 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(list, 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(list).toEqual(["a", "b", "c", "d"]);
  });

  it("changes nothing for the same or an impossible index", () => {
    const list = ["a", "b"];
    expect(moveItem(list, 1, 1)).toEqual(list);
    expect(moveItem(list, 0, 5)).toEqual(list);
    expect(moveItem(list, -1, 0)).toEqual(list);
  });
});

describe("autoScrollSpeed", () => {
  const box = { top: 100, bottom: 500, edge: 50, maxSpeed: 1000 };

  it("does not scroll away from the edges", () => {
    expect(autoScrollSpeed({ ...box, pointerY: 300 })).toBe(0);
    expect(autoScrollSpeed({ ...box, pointerY: 150 })).toBe(0);
    expect(autoScrollSpeed({ ...box, pointerY: 450 })).toBe(0);
  });

  it("scrolls faster the deeper the pointer is in an edge, up to the maximum", () => {
    expect(autoScrollSpeed({ ...box, pointerY: 125 })).toBe(-500);
    expect(autoScrollSpeed({ ...box, pointerY: 100 })).toBe(-1000);
    expect(autoScrollSpeed({ ...box, pointerY: 20 })).toBe(-1000);
    expect(autoScrollSpeed({ ...box, pointerY: 475 })).toBe(500);
    expect(autoScrollSpeed({ ...box, pointerY: 900 })).toBe(1000);
  });

  it("stops at the ends of the scroll when told where they are", () => {
    expect(autoScrollSpeed({ ...box, pointerY: 100, scrollTop: 0, maxScrollTop: 800 })).toBe(0);
    expect(autoScrollSpeed({ ...box, pointerY: 100, scrollTop: 10, maxScrollTop: 800 })).toBe(
      -1000,
    );
    expect(autoScrollSpeed({ ...box, pointerY: 500, scrollTop: 800, maxScrollTop: 800 })).toBe(0);
    expect(autoScrollSpeed({ ...box, pointerY: 500, scrollTop: 799, maxScrollTop: 800 })).toBe(
      1000,
    );
  });

  it("has sensible defaults and ignores a box with no height", () => {
    expect(autoScrollSpeed({ pointerY: 0, top: 0, bottom: 400 })).toBe(-900);
    expect(autoScrollSpeed({ pointerY: 10, top: 50, bottom: 50 })).toBe(0);
  });
});
