import { describe, expect, it } from "vite-plus/test";
import type { ActivityEntry } from "~/lib/recents/types";
import { ACTIVITY_TYPE_OPTIONS, matchesActivityType } from "./ActivityTypeChips";

const row = (over: Partial<ActivityEntry>): ActivityEntry => ({
  id: "e1",
  kind: "prompt",
  detail: "itinerary",
  label: "three days in Porto",
  cityName: "Porto",
  refId: "sess-1",
  occurredAt: new Date().toISOString(),
  ...over,
});

const editRow = row({ kind: "trip_edit", detail: "trip_edit", tripId: "t1" });
const promptRow = row({});

describe("Trip edits chip", () => {
  it("keeps only trip edit rows", () => {
    expect(ACTIVITY_TYPE_OPTIONS.find((o) => o.id === "trip_edit")!.label).toBe("Trip edits");
    expect(matchesActivityType(editRow, "trip_edit")).toBe(true);
    expect(matchesActivityType(promptRow, "trip_edit")).toBe(false);
    expect(matchesActivityType(editRow, "itinerary")).toBe(false);
    expect(matchesActivityType(editRow, "all")).toBe(true);
  });
});
