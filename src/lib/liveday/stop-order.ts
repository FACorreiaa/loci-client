/* ============================================================
   "Best order": what is asked of the server, and what comes back.

   The server (SuggestStopOrder) saves nothing. It answers with the
   same stops in a shorter order, measured in straight lines, and
   the distance before and after. Taking it is one ordinary reorder.

   No framework here, and the same rules as the iPhone's
   StopOrder.swift, so both ask the same question of the same day.
   ============================================================ */

import type { RouteStart } from "./day-model";
import type { Coord, LiveStop } from "./types";

/** The most stops the server orders in one go. */
export const MAX_ORDER_POINTS = 25;

/** One stop as the server sees it. A fixed point keeps its place. */
export interface OrderPoint {
  id: string;
  /** Left out, the point adds no distance: it is not on the route. */
  position?: Coord;
  fixed: boolean;
}

export interface OrderRequest {
  points: OrderPoint[];
  /** Where the route begins, when it begins somewhere. */
  origin?: Coord;
}

/** The server's answer, as plain values. */
export interface OrderAnswer {
  orderedIds: readonly string[];
  beforeMeters: number;
  afterMeters: number;
}

/** A shorter order, shown before anything moves. */
export interface OrderSuggestion {
  dayId: string;
  /** The question it answers: once the day no longer asks it, it is stale. */
  key: string;
  order: string[];
  beforeMeters: number;
  afterMeters: number;
  savedMeters: number;
}

/**
 * The question for a day, or nothing when there is no order to improve.
 *
 * Every stop of the day goes in, so the answer is the whole day's order.
 * Done, skipped and unplaced stops, and the stop the route starts from, go
 * in fixed and with no position: they keep their place and add no distance,
 * as the route itself skips them. Locked and timed stops keep their place
 * too, but count. Two stops at least must be free to move; a stop still on
 * its way to the server (an id starting `new:`) means not yet.
 */
export function orderRequest(
  stops: readonly LiveStop[],
  start?: RouteStart,
): OrderRequest | undefined {
  if (stops.length < 2 || stops.length > MAX_ORDER_POINTS) return undefined;
  if (stops.some((s) => s.id.startsWith("new:"))) return undefined;
  const points = stops.map((s): OrderPoint => {
    const onRoute = s.status === "open" && s.position !== undefined && s.id !== start?.stopId;
    if (!onRoute || !s.position) return { id: s.id, fixed: true };
    return { id: s.id, position: s.position, fixed: s.locked || s.timed === true };
  });
  if (points.filter((p) => p.position && !p.fixed).length < 2) return undefined;
  return { points, origin: start?.position };
}

const round = (n: number) => n.toFixed(5);
const at = (c?: Coord) => (c ? `${round(c.latitude)},${round(c.longitude)}` : "-");

/** Two requests with the same key ask the same question. */
export function orderRequestKey(request: OrderRequest): string {
  return [
    at(request.origin),
    ...request.points.map((p) => `${p.id}|${p.fixed ? 1 : 0}|${at(p.position)}`),
  ].join(";");
}

/**
 * The answer as something to show, or nothing when there is nothing to
 * offer: the same order, or an answer that is not the same stops.
 */
export function orderSuggestion(
  dayId: string,
  request: OrderRequest,
  answer: OrderAnswer,
): OrderSuggestion | undefined {
  const asked = request.points.map((p) => p.id);
  const order = [...answer.orderedIds];
  if (order.length !== asked.length) return undefined;
  const wanted = new Set(asked);
  if (new Set(order).size !== order.length || order.some((id) => !wanted.has(id))) {
    return undefined;
  }
  if (order.every((id, i) => id === asked[i])) return undefined;
  return {
    dayId,
    key: orderRequestKey(request),
    order,
    beforeMeters: answer.beforeMeters,
    afterMeters: answer.afterMeters,
    savedMeters: Math.max(0, answer.beforeMeters - answer.afterMeters),
  };
}
