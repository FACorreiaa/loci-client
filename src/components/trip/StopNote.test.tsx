// @vitest-environment happy-dom
// `settle` applies queued reactive writes: each simulated event below is its
// own turn for a real user, so its writes must land before the next one fires.
import { flush as settle } from "solid-js";
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import StopNote from "./StopNote";

let host: HTMLDivElement;
let dispose: () => void;
const onCommit = vi.fn();

const mount = (props: { note?: string; editable: boolean }) => {
  dispose = render(() => <StopNote {...props} onCommit={onCommit} />, host);
  return host.querySelector<HTMLTextAreaElement>("textarea");
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const type = (el: HTMLTextAreaElement, value: string) => {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  settle();
};
const focus = (el: HTMLTextAreaElement) =>
  el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
const blur = async (el: HTMLTextAreaElement) => {
  el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  await flush();
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  onCommit.mockReset();
});
afterEach(() => {
  dispose();
  host.remove();
});

describe("StopNote", () => {
  it("commits once on blur and not on input", async () => {
    const ta = mount({ note: "", editable: true })!;
    focus(ta);
    type(ta, "b");
    type(ta, "bo");
    type(ta, "  book ahead  ");
    expect(onCommit).not.toHaveBeenCalled();
    await blur(ta);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("book ahead");
  });

  it("does not commit unchanged text", async () => {
    const ta = mount({ note: "book ahead", editable: true })!;
    focus(ta);
    await blur(ta);
    focus(ta);
    type(ta, "  book ahead ");
    await blur(ta);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("does not commit again for text it already saved", async () => {
    const ta = mount({ note: "", editable: true })!;
    focus(ta);
    type(ta, "one");
    await blur(ta);
    focus(ta);
    await blur(ta);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("retries a note whose save failed", async () => {
    onCommit.mockResolvedValueOnce(false);
    const ta = mount({ note: "", editable: true })!;
    focus(ta);
    type(ta, "one");
    await blur(ta);
    focus(ta);
    await blur(ta);
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it("enforces 2000 characters", () => {
    const ta = mount({ note: "", editable: true })!;
    expect(ta.maxLength).toBe(2000);
    expect(host.textContent).toContain("0 / 2000");
    type(ta, "x".repeat(2100));
    expect(ta.value).toHaveLength(2000);
    expect(host.textContent).toContain("2000 / 2000");
  });

  it("closes on an unchanged blur once focused, and on Escape", async () => {
    const onDone = vi.fn();
    dispose = render(
      () => <StopNote note="a" editable onCommit={onCommit} onDone={onDone} />,
      host,
    );
    const ta = host.querySelector("textarea")!;
    await blur(ta);
    expect(onDone).not.toHaveBeenCalled();
    focus(ta);
    await blur(ta);
    expect(onDone).toHaveBeenCalledTimes(1);
    focus(ta);
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onDone).toHaveBeenCalledTimes(2);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("labels a note 'Note:' when it is not the viewer's own", () => {
    dispose = render(
      () => <StopNote note="Hi" editable={false} own={false} onCommit={onCommit} />,
      host,
    );
    expect(host.textContent).toBe("Note: Hi");
  });

  it("read-only mode shows the note as text, and nothing when empty", () => {
    mount({ note: "Quiet after 5pm", editable: false });
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.textContent).toContain("Quiet after 5pm");
    dispose();
    mount({ note: undefined, editable: false });
    expect(host.textContent).toBe("");
  });
});
