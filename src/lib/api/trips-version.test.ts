// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { create } from "@bufbuild/protobuf";
import { QueryClient } from "@tanstack/solid-query";

const wire = vi.hoisted(() => ({
  respond: undefined as undefined | (() => Record<string, unknown>),
}));

vi.mock("../connect-transport", () => ({
  transport: {
    unary: async (method: { name: string; output: never }) => ({
      stream: false,
      method,
      header: new Headers(),
      trailer: new Headers(),
      message: create(method.output, (wire.respond?.() ?? {}) as never),
    }),
  },
}));

import { newerTrip, readTrip, rememberTrip, tripKeys, type Trip } from "./trips";

const trip = (version: bigint, title = `v${version}`): Trip =>
  ({ id: "t1", version, title, cityName: "Lisbon", days: [], stays: [], flights: [] }) as never;

let qc: QueryClient;
const held = () => qc.getQueryData<Trip>(tripKeys.detail("t1"));

beforeEach(() => {
  qc = new QueryClient();
  wire.respond = undefined;
});

describe("the page's copy of a trip never goes back a version", () => {
  it("keeps the higher version, and takes an equal one", () => {
    const five = trip(5n);
    expect(newerTrip(five, trip(4n))).toBe(five);
    const six = trip(6n);
    expect(newerTrip(five, six)).toBe(six);
    // The same version is a different copy of the same trip (a tick written in): taken.
    const again = trip(5n, "again");
    expect(newerTrip(five, again)).toBe(again);
    expect(newerTrip(undefined, five)).toBe(five);
    // Another trip altogether is not compared.
    const other = { ...trip(1n), id: "t2" };
    expect(newerTrip(five, other)).toBe(other);
  });

  it("rememberTrip does not write an older answer over a newer save", () => {
    rememberTrip(qc, trip(6n));
    expect(rememberTrip(qc, trip(5n)).version).toBe(6n);
    expect(held()?.version).toBe(6n);
    expect(rememberTrip(qc, trip(7n)).version).toBe(7n);
    expect(held()?.version).toBe(7n);
  });

  it("a read that answers after a newer save keeps the save", async () => {
    // The read was sent at version 5; while it was on its way a save made 6.
    wire.respond = () => ({ id: "t1", version: 5n, title: "read" });
    qc.setQueryData(tripKeys.detail("t1"), trip(6n, "saved"));
    const got = await readTrip(qc, "t1");
    expect(got.version).toBe(6n);
    expect(got.title).toBe("saved");
  });

  it("a read takes what the server has when nothing newer is held", async () => {
    wire.respond = () => ({ id: "t1", version: 7n, title: "read" });
    qc.setQueryData(tripKeys.detail("t1"), trip(6n, "saved"));
    expect((await readTrip(qc, "t1")).title).toBe("read");
  });
});
