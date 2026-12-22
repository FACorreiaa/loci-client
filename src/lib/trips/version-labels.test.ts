import { describe, expect, it } from "vite-plus/test";
import { versionSourceLabel } from "./version-labels";

describe("versionSourceLabel", () => {
  it("maps known values and defaults to Saved", () => {
    expect(versionSourceLabel("editor")).toBe("Edited");
    expect(versionSourceLabel("note")).toBe("Note");
    expect(versionSourceLabel("rename")).toBe("Renamed");
    expect(versionSourceLabel("restore")).toBe("Restored");
    expect(versionSourceLabel("chat")).toBe("Lugarly");
    expect(versionSourceLabel("")).toBe("Saved");
    expect(versionSourceLabel("something-new")).toBe("Saved");
  });
});
