import { flush } from "solid-js";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { dismissToast, toasts } from "~/lib/toast-store";
import { toastForFinish, toastForMark } from "./mark-toast";

const at = {
  tripId: "t1",
  dayId: "d2",
  dayNumber: 2,
  tripTitle: "Lisbon in spring",
  progressOn: true,
};

afterEach(() => {
  for (const t of toasts) dismissToast(t.id);
  flush();
});

describe("toastForMark", () => {
  it("a paid trip finish names the points", () => {
    toastForMark({ tripFinished: true, dayFinished: true, points: 40 }, at);
    flush();
    expect(toasts[0]).toMatchObject({
      id: "field-trip-t1",
      title: "Trip finished · +40 field score",
      action: { label: "Field", href: "/field" },
    });
  });
  it("a finish that pays nothing says only that", () => {
    toastForMark({ tripFinished: true, dayFinished: true, points: 0 }, at);
    flush();
    expect(toasts[0].title).toBe("Trip finished");
    expect(toasts[0].action).toBeUndefined();
  });
  it("a day that pays nothing says only that", () => {
    toastForMark({ tripFinished: false, dayFinished: true, points: 0 }, at);
    flush();
    expect(toasts[0].title).toBe("Day 2 finished");
  });
  it("every stop names the trip, and is the only toast", () => {
    toastForMark({ tripFinished: true, dayFinished: true, points: 40, everyStop: true }, at);
    flush();
    expect(toasts.map((t) => t.title)).toEqual(["Every stop · Lisbon in spring"]);
    expect(toasts[0].id).toBe("trip-every-t1");
  });
  it("every stop is not said with the switch off", () => {
    toastForMark(
      { tripFinished: false, dayFinished: false, points: 0, everyStop: true },
      { ...at, progressOn: false },
    );
    flush();
    expect(toasts).toHaveLength(0);
  });
  it("a tick that finishes nothing raises nothing", () => {
    toastForMark({ tripFinished: false, dayFinished: false, points: 8, everyStop: false }, at);
    flush();
    expect(toasts).toHaveLength(0);
  });
});

describe("toastForFinish", () => {
  it("a bulk mark's finish", () => {
    toastForFinish(
      { tripFinished: true, everyStop: false },
      { tripId: "t1", tripTitle: "Lisbon in spring", progressOn: true },
    );
    flush();
    expect(toasts[0].title).toBe("Trip finished");
  });
});
