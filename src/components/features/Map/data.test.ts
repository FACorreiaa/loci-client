import { describe, expect, it } from "vite-plus/test";
import { buildPoiData, buildRouteLegData, buildUserDotData, createPoiIndex } from "./data";
import type { POI } from "./types";

const poi = (over: Partial<POI>): POI => ({
  id: "s1",
  name: "Casa Milà",
  category: "",
  latitude: 41.3953,
  longitude: 2.1619,
  ...over,
});

describe("buildPoiData", () => {
  it("numbers and colours pins by day unless the caller says otherwise", () => {
    const { points } = buildPoiData(
      [poi({ day: 0 }), poi({ id: "s2", name: "La Boqueria", label: "B", color: "#123456" })],
      createPoiIndex(),
    );
    expect(points.features[0].properties).toMatchObject({ label: "1" });
    expect(points.features[1].properties).toMatchObject({ label: "B", color: "#123456" });
  });

  it("indexes a pin by its name and, separately, by its id", () => {
    const index = createPoiIndex();
    buildPoiData([poi({})], index);
    expect(index.featureIdByName.get("Casa Milà")).toBe(1);
    expect(index.featureIdByName.get("s1")).toBeUndefined();
    expect(index.featureIdById.get("s1")).toBe(1);
  });

  it("draws no straight line through pins that have no day", () => {
    const { routes } = buildPoiData([poi({}), poi({ id: "s2", name: "B" })], createPoiIndex());
    expect(routes.features).toHaveLength(0);
  });
});

describe("live day map data", () => {
  it("keeps each leg's line and whether it is dashed, dropping empty legs", () => {
    const data = buildRouteLegData([
      {
        coordinates: [
          [2.1, 41.3],
          [2.2, 41.4],
        ],
        dashed: false,
      },
      {
        coordinates: [
          [2.2, 41.4],
          [2.3, 41.5],
        ],
        dashed: true,
      },
      { coordinates: [[2.3, 41.5]], dashed: false },
    ]);
    expect(data.features.map((f) => f.properties?.dashed)).toEqual([false, true]);
  });

  it("draws the you-are-here dot only for a usable position", () => {
    expect(buildUserDotData(null).features).toHaveLength(0);
    expect(buildUserDotData({ latitude: 0, longitude: 0 }).features).toHaveLength(0);
    expect(buildUserDotData({ latitude: 41.4, longitude: 2.17 }).features[0].geometry).toEqual({
      type: "Point",
      coordinates: [2.17, 41.4],
    });
  });
});
