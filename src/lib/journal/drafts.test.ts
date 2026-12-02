import { createEffect, createRoot, flush } from "solid-js";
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

  it("drops a draft typed back to the saved words, via an effect on settled()", () => {
    const days = [["d1", "Saved words"]] as const;
    const { drafts, dispose } = createRoot((disposeRoot) => {
      const owned = createDiaryDrafts();
      createEffect(
        () => owned.settled(days),
        (ids) => {
          if (ids.length) owned.drop(ids);
        },
      );
      return { drafts: owned, dispose: disposeRoot };
    });
    flush();
    drafts.edit("d1", "Saved words and more");
    flush();
    expect(drafts.text("d1", "Saved words")).toBe("Saved words and more");
    // Deleted back to what the server has: no stale draft should remain to
    // mask a later change made on another device.
    drafts.edit("d1", "Saved words");
    flush();
    expect(drafts.text("d1", "Changed elsewhere")).toBe("Changed elsewhere");
    dispose();
  });
});
