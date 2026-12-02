// @vitest-environment happy-dom
//
// The route table is built from the files under src/routes. Tests sit beside
// the pages they cover, and must never become pages themselves.
import { describe, expect, it } from "vite-plus/test";
import { routes } from "./routes";

const paths = () => routes.map((r) => String(r.path));

describe("route table", () => {
  it("has no route made from a test file", () => {
    expect(paths().length).toBeGreaterThan(0);
    expect(paths().filter((p) => p.endsWith(".test") || p.includes(".test"))).toEqual([]);
  });

  it("still lists the trip pages the tests sit beside", () => {
    expect(paths()).toEqual(expect.arrayContaining(["/trips", "/trips/:id"]));
  });
});
