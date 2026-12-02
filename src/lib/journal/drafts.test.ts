import { createRoot, flush } from "solid-js";
import { describe, expect, it } from "vite-plus/test";
import { createDiaryDrafts } from "./drafts";

// Created inside a root, written to from outside it: a write in the root's
// own body is a write in an owned scope.
const mount = () => createRoot((dispose) => ({ drafts: createDiaryDrafts(), dispose }));

describe("createDiaryDrafts", () => {
  it("keeps what is being typed through a refetch of the day", () => {
    const { drafts, dispose } = mount();
    drafts.edit("d2", "Rain all morning, then");
    flush();
    // The refetch hands over a fresh day with the old server text.
    expect(drafts.text("d2", "")).toBe("Rain all morning, then");
    expect(drafts.text("d1", "Saved before")).toBe("Saved before");
    dispose();
  });

  it("lets the server text show once it has caught up with the draft", () => {
    const { drafts, dispose } = mount();
    drafts.edit("d1", "Pastéis at Belém ");
    flush();
    drafts.settle("d1", "Pastéis at Belém");
    flush();
    expect(drafts.text("d1", "Edited elsewhere")).toBe("Edited elsewhere");
    dispose();
  });

  it("keeps a draft the server has not caught up with", () => {
    const { drafts, dispose } = mount();
    drafts.edit("d1", "newer words");
    flush();
    drafts.settle("d1", "older words");
    flush();
    expect(drafts.text("d1", "older words")).toBe("newer words");
    dispose();
  });
});
