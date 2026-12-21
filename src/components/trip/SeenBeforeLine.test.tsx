// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import SeenBeforeLine from "./SeenBeforeLine";

let host: HTMLDivElement;
let dispose: (() => void) | undefined;

const mount = (props: Parameters<typeof SeenBeforeLine>[0]) => {
  dispose?.();
  dispose = render(() => <SeenBeforeLine {...props} />, host);
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

describe("SeenBeforeLine", () => {
  it("says how many, and marks them on one tap", () => {
    const onMark = vi.fn();
    mount({ count: 3, busy: false, online: true, onMark });
    expect(host.textContent).toContain("You've already seen 3 of these places.");
    const button = host.querySelector("button")!;
    expect(button.textContent).toContain("Mark them seen");
    expect(button.getAttribute("aria-label")).toBe("Mark 3 places you've already seen");
    button.click();
    expect(onMark).toHaveBeenCalledTimes(1);
  });
  it("one place reads as one", () => {
    mount({ count: 1, busy: false, online: true, onMark: vi.fn() });
    expect(host.textContent).toContain("You've already seen 1 of these places.");
    expect(host.querySelector("button")!.textContent).toContain("Mark it seen");
  });
  it("draws nothing for none", () => {
    mount({ count: 0, busy: false, online: true, onMark: vi.fn() });
    expect(host.children).toHaveLength(0);
  });
  it("cannot be tapped while it runs or offline", () => {
    mount({ count: 2, busy: true, online: true, onMark: vi.fn() });
    expect(host.querySelector("button")!.disabled).toBe(true);
    mount({ count: 2, busy: false, online: false, onMark: vi.fn() });
    expect(host.querySelector("button")!.disabled).toBe(true);
  });
});
