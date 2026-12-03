import { describe, expect, it } from "vite-plus/test";
import { arrivalOffer, dismissArrival, noArrival, onFix, type Fix } from "./arrival";
import type { LiveStop } from "./types";

const PIN = { latitude: 41.4036, longitude: 2.1744 };
/** About 111 m per 0.001 degree of latitude. */
const north = (meters: number, accuracy: number | undefined = 10): Fix => ({
  latitude: PIN.latitude + meters / 111_195,
  longitude: PIN.longitude,
  accuracy,
});

const stop = (over: Partial<LiveStop> = {}): LiveStop => ({
  id: "a",
  name: "Sagrada Família",
  position: PIN,
  status: "open",
  locked: false,
  doubtful: false,
  ...over,
});

const after = (stops: LiveStop[], ...fixes: Fix[]) =>
  fixes.reduce((state, fix) => onFix(state, stops, fix), noArrival());

describe("arrival", () => {
  it("offers a stop after two accurate fixes in a row within 40 m", () => {
    const stops = [stop()];
    expect(arrivalOffer(after(stops, north(30)), stops)).toBeUndefined();
    expect(arrivalOffer(after(stops, north(30), north(35)), stops)?.id).toBe("a");
  });

  it("does not offer from further than 40 m", () => {
    const stops = [stop()];
    expect(arrivalOffer(after(stops, north(45), north(45)), stops)).toBeUndefined();
  });

  it("needs 25 m for a stop whose position is doubted", () => {
    const stops = [stop({ doubtful: true })];
    expect(arrivalOffer(after(stops, north(30), north(30)), stops)).toBeUndefined();
    expect(arrivalOffer(after(stops, north(20), north(20)), stops)?.id).toBe("a");
  });

  it("does not count a fix that is inaccurate or of unknown accuracy", () => {
    const stops = [stop()];
    expect(arrivalOffer(after(stops, north(10, 80), north(10, 80)), stops)).toBeUndefined();
    expect(
      arrivalOffer(after(stops, { ...north(10), accuracy: undefined }, north(10)), stops),
    ).toBeUndefined();
  });

  it("starts the count again after an inaccurate fix or a step away", () => {
    const stops = [stop()];
    expect(arrivalOffer(after(stops, north(10), north(10, 90), north(10)), stops)).toBeUndefined();
    expect(arrivalOffer(after(stops, north(10), north(200), north(10)), stops)).toBeUndefined();
  });

  it("never offers a stop that is done, skipped or has no position", () => {
    for (const s of [
      stop({ status: "done" }),
      stop({ status: "skipped" }),
      stop({ position: undefined }),
    ]) {
      expect(arrivalOffer(after([s], north(5), north(5)), [s])).toBeUndefined();
    }
  });

  it("stops offering once the stop is ticked", () => {
    const state = after([stop()], north(5), north(5));
    expect(arrivalOffer(state, [stop({ status: "done" })])).toBeUndefined();
  });

  it("keeps the offer away after Not yet, even on later fixes", () => {
    const stops = [stop()];
    let state = dismissArrival(after(stops, north(5), north(5)), "a");
    expect(arrivalOffer(state, stops)).toBeUndefined();
    state = onFix(onFix(state, stops, north(5)), stops, north(5));
    expect(arrivalOffer(state, stops)).toBeUndefined();
  });

  it("offers the nearer of two stops in range, and the other one after a Not yet", () => {
    const b = stop({
      id: "b",
      position: { latitude: PIN.latitude + 30 / 111_195, longitude: PIN.longitude },
    });
    const stops = [stop(), b];
    let state = after(stops, north(10), north(10));
    expect(arrivalOffer(state, stops)?.id).toBe("a");
    state = dismissArrival(state, "a");
    state = onFix(onFix(state, stops, north(10)), stops, north(10));
    expect(arrivalOffer(state, stops)?.id).toBe("b");
  });
});
