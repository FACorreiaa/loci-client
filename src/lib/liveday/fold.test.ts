import { describe, expect, it } from "vite-plus/test";
import { foldSummary, orderAfterOpenMove } from "./fold";

/** Lower-case ids are open; upper-case ones are done or skipped. */
const isOpen = (id: string) => id === id.toLowerCase();
const move = (day: string, from: number, to: number) =>
  orderAfterOpenMove(day.split(""), isOpen, from, to).join("");

describe("orderAfterOpenMove", () => {
  it("moves within a day with nothing folded like a plain move", () => {
    expect(move("abcd", 0, 2)).toBe("bcad");
    expect(move("abcd", 3, 0)).toBe("dabc");
  });

  it("leaves done stops at the start where they are", () => {
    // open: a b c
    expect(move("XYabc", 2, 0)).toBe("XYcab");
    expect(move("XYabc", 0, 2)).toBe("XYbca");
    expect(move("XYabc", 0, 1)).toBe("XYbac");
  });

  it("keeps a done stop in the middle beside its neighbours", () => {
    // open: a b c d
    expect(move("abXcd", 3, 0)).toBe("dabXc");
    expect(move("abXcd", 0, 3)).toBe("bXcda");
    // Down one, across the fold: right after the open stop that now precedes it.
    expect(move("abXcd", 1, 2)).toBe("aXcbd");
    // Up one, across the fold.
    expect(move("abXcd", 2, 1)).toBe("acbXd");
  });

  it("leaves done stops at the end where they are", () => {
    expect(move("abcXY", 0, 2)).toBe("bcaXY");
    expect(move("abcXY", 2, 0)).toBe("cabXY");
  });

  it("handles done stops at the start, the middle and the end together", () => {
    expect(move("XaYbcZ", 2, 0)).toBe("XcaYbZ");
    expect(move("XaYbcZ", 0, 2)).toBe("XYbcaZ");
  });

  it("keeps every stop exactly once", () => {
    const day = "XaYbcZd";
    for (let from = 0; from < 4; from++) {
      for (let to = 0; to < 4; to++) {
        expect(move(day, from, to).split("").sort().join("")).toBe(day.split("").sort().join(""));
        // The open stops read as a plain move of the open list.
        const open = move(day, from, to).split("").filter(isOpen).join("");
        const plain = "abcd".split("");
        const [m] = plain.splice(from, 1);
        plain.splice(to, 0, m);
        expect(open).toBe(plain.join(""));
        // The folded stops never change order among themselves.
        expect(
          move(day, from, to)
            .split("")
            .filter((id) => !isOpen(id))
            .join(""),
        ).toBe("XYZ");
      }
    }
  });

  it("answers the same order when nothing moves or the move makes no sense", () => {
    expect(move("aXb", 1, 1)).toBe("aXb");
    expect(move("aXb", 0, 5)).toBe("aXb");
    expect(move("aXb", -1, 0)).toBe("aXb");
    expect(move("XY", 0, 0)).toBe("XY");
  });
});

describe("foldSummary", () => {
  it("counts done and skipped, leaving out what there is none of", () => {
    expect(foldSummary(["done"])).toBe("1 done");
    expect(foldSummary(["done", "skipped", "done", "open"])).toBe("2 done, 1 skipped");
    expect(foldSummary(["skipped"])).toBe("1 skipped");
    expect(foldSummary(["open"])).toBe("");
  });
});
