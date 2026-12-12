import { describe, expect, it } from "vite-plus/test";
import {
  MAX_ORDER_POINTS,
  orderRequest,
  orderRequestKey,
  orderSuggestion,
  type OrderRequest,
} from "./stop-order";
import type { LiveStop } from "./types";

const stop = (id: string, over: Partial<LiveStop> = {}): LiveStop => ({
  id,
  name: id.toUpperCase(),
  position: { latitude: 41.4 + id.charCodeAt(0) / 1000, longitude: 2.17 },
  status: "open",
  locked: false,
  doubtful: false,
  ...over,
});

describe("orderRequest", () => {
  it("sends every stop, open ones with their position, and the start as origin", () => {
    const req = orderRequest([stop("a"), stop("b"), stop("c")], {
      position: { latitude: 41.39, longitude: 2.16 },
    });
    expect(req?.points.map((p) => [p.id, p.fixed, !!p.position])).toEqual([
      ["a", false, true],
      ["b", false, true],
      ["c", false, true],
    ]);
    expect(req?.origin).toEqual({ latitude: 41.39, longitude: 2.16 });
  });

  it("fixes locked and timed stops in place, but keeps their position", () => {
    const req = orderRequest([stop("a", { locked: true }), stop("b", { timed: true }), stop("c")]);
    // Only one stop is free to move: nothing to improve.
    expect(req).toBeUndefined();
    const four = orderRequest([
      stop("a", { locked: true }),
      stop("b", { timed: true }),
      stop("c"),
      stop("d"),
    ]);
    expect(four?.points.map((p) => [p.id, p.fixed, !!p.position])).toEqual([
      ["a", true, true],
      ["b", true, true],
      ["c", false, true],
      ["d", false, true],
    ]);
  });

  it("sends done, skipped, unplaced and the starting stop fixed and with no position", () => {
    const req = orderRequest(
      [
        stop("a"),
        stop("b", { status: "done" }),
        stop("c", { status: "skipped" }),
        stop("d", { position: undefined }),
        stop("e"),
        stop("f"),
      ],
      { position: stop("a").position!, stopId: "a" },
    );
    expect(req?.points.map((p) => [p.id, p.fixed, !!p.position])).toEqual([
      ["a", true, false],
      ["b", true, false],
      ["c", true, false],
      ["d", true, false],
      ["e", false, true],
      ["f", false, true],
    ]);
  });

  it("asks nothing while a stop is still on its way to the server", () => {
    expect(orderRequest([stop("a"), stop("b"), stop("new:1")])).toBeUndefined();
  });

  it("asks nothing for fewer than two stops or more than the server takes", () => {
    expect(orderRequest([stop("a")])).toBeUndefined();
    const many = Array.from({ length: MAX_ORDER_POINTS + 1 }, (_, i) => stop(`s${i}`));
    expect(orderRequest(many)).toBeUndefined();
    expect(orderRequest(many.slice(0, MAX_ORDER_POINTS))).toBeDefined();
  });
});

describe("orderRequestKey", () => {
  it("changes when the question does", () => {
    const base = orderRequest([stop("a"), stop("b"), stop("c")])!;
    expect(orderRequestKey(base)).toBe(
      orderRequestKey(orderRequest([stop("a"), stop("b"), stop("c")])!),
    );
    const ticked = orderRequest([stop("a", { status: "done" }), stop("b"), stop("c")])!;
    expect(orderRequestKey(ticked)).not.toBe(orderRequestKey(base));
    const moved = orderRequest([stop("b"), stop("a"), stop("c")])!;
    expect(orderRequestKey(moved)).not.toBe(orderRequestKey(base));
  });
});

const req: OrderRequest = orderRequest([stop("a"), stop("b"), stop("c")])!;
const answer = (orderedIds: string[]) =>
  orderSuggestion("d1", req, { orderedIds, beforeMeters: 10, afterMeters: 5 });

describe("orderSuggestion", () => {
  it("offers a new order with what it saves", () => {
    const s = orderSuggestion("d1", req, {
      orderedIds: ["c", "a", "b"],
      beforeMeters: 3400,
      afterMeters: 2000,
    });
    expect(s).toMatchObject({ dayId: "d1", order: ["c", "a", "b"], savedMeters: 1400 });
    expect(s?.key).toBe(orderRequestKey(req));
  });

  it("offers nothing for the same order", () => {
    expect(
      orderSuggestion("d1", req, {
        orderedIds: ["a", "b", "c"],
        beforeMeters: 10,
        afterMeters: 10,
      }),
    ).toBeUndefined();
  });

  it("offers nothing for an answer that is not the same stops", () => {
    expect(answer(["c", "a"])).toBeUndefined();
    expect(answer(["c", "a", "x"])).toBeUndefined();
    expect(answer(["c", "c", "a"])).toBeUndefined();
  });
});
