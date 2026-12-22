import { describe, expect, it, vi } from "vite-plus/test";
import type { Trip, TripDay, TripStop } from "~/lib/api/trips";
import type { StopMark } from "~/lib/api/gamification";
import { createFinishHeal } from "./finish-heal";

/** One day per inner array; stop ids s1…, day ids d1…. No finishedAt, no completedAt. */
function tripOf(marks: StopMark[][]): Trip {
  let n = 0;
  const days = marks.map(
    (row, i) =>
      ({
        id: `d${i + 1}`,
        stops: row.map((mark) => ({ id: `s${++n}`, mark }) as TripStop),
      }) as TripDay,
  );
  return { id: "t1", days } as Trip;
}

const done = tripOf([["done", "skipped"], ["done"]]);

describe("createFinishHeal", () => {
  it("asks for each unstamped day, in order, and leaves the count to the server", async () => {
    const calls: unknown[] = [];
    const heal = createFinishHeal({
      completeDay: async (i) => (calls.push(i), { tripCompleted: false, points: 0 }),
      onFinished: vi.fn(),
      reread: vi.fn(),
    });
    await heal(done);
    expect(calls).toEqual([
      { tripId: "t1", dayId: "d1", stopsDone: 0 },
      { tripId: "t1", dayId: "d2", stopsDone: 0 },
    ]);
  });
  it("says the trip finished once, and reads it again", async () => {
    const onFinished = vi.fn();
    const reread = vi.fn();
    const heal = createFinishHeal({
      completeDay: async (i) => ({ tripCompleted: i.dayId === "d2", points: 0 }),
      onFinished,
      reread,
    });
    await heal(done);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(reread).toHaveBeenCalledWith("t1");
  });
  it("never asks twice for one trip, even when the finish is still absent", async () => {
    const completeDay = vi.fn(async () => ({ tripCompleted: false, points: 0 }));
    const heal = createFinishHeal({ completeDay, onFinished: vi.fn(), reread: vi.fn() });
    await heal(done);
    await heal(done);
    expect(completeDay).toHaveBeenCalledTimes(2);
  });
  it("asks nothing while a stop is open, and that trip can still heal later", async () => {
    const completeDay = vi.fn(async () => ({ tripCompleted: false, points: 0 }));
    const heal = createFinishHeal({ completeDay, onFinished: vi.fn(), reread: vi.fn() });
    await heal(tripOf([["done", "open"]]));
    expect(completeDay).not.toHaveBeenCalled();
    await heal(tripOf([["done", "done"]]));
    expect(completeDay).toHaveBeenCalledTimes(1);
  });
  it("a failed call stops there and is not retried", async () => {
    const completeDay = vi.fn(async () => {
      throw new Error("down");
    });
    const heal = createFinishHeal({ completeDay, onFinished: vi.fn(), reread: vi.fn() });
    await heal(done);
    await heal(done);
    expect(completeDay).toHaveBeenCalledTimes(1);
  });
});
