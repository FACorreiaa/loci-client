// @vitest-environment happy-dom

import { render } from "@solidjs/web";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { Loader2, MapPin } from "./index";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
});

function mount(ui: () => import("@solidjs/web").JSX.Element) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(ui, host);
  return host;
}

describe("createLucideIcon", () => {
  it("renders lucide-solid's markup: defaults, classes and the icon's children", () => {
    const host = mount(() => <MapPin class="h-4 w-4" aria-hidden="true" />);
    const svg = host.querySelector("svg")!;

    expect(svg.getAttribute("width")).toBe("24");
    expect(svg.getAttribute("stroke")).toBe("currentColor");
    expect(svg.getAttribute("stroke-width")).toBe("2");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("class")).toBe("lucide lucide-icon lucide-map-pin h-4 w-4");
    expect([...svg.children].map((c) => c.tagName.toLowerCase())).toEqual(["path", "circle"]);
  });

  it("names an aliased icon by its canonical lucide name", () => {
    const host = mount(() => <Loader2 />);
    expect(host.querySelector("svg")!.classList.contains("lucide-loader-circle")).toBe(true);
  });

  it("accepts the structured class form the classList codemod produces", () => {
    const host = mount(() => <MapPin class={["base", { on: true, off: false }]} />);
    const cls = host.querySelector("svg")!.getAttribute("class");
    expect(cls).toContain("base");
    expect(cls).toContain("on");
    expect(cls).not.toContain("off");
  });

  it("honours size, color and strokeWidth", () => {
    const host = mount(() => <MapPin size={16} color="red" strokeWidth={1.5} />);
    const svg = host.querySelector("svg")!;
    expect(svg.getAttribute("width")).toBe("16");
    expect(svg.getAttribute("height")).toBe("16");
    expect(svg.getAttribute("stroke")).toBe("red");
    expect(svg.getAttribute("stroke-width")).toBe("1.5");
  });

  it("keeps a default when a prop is passed as undefined", () => {
    const on = false;
    const host = mount(() => (
      <MapPin fill={on ? "currentColor" : undefined} stroke-width={undefined} />
    ));
    const svg = host.querySelector("svg")!;
    expect(svg.getAttribute("fill")).toBe("none");
    expect(svg.getAttribute("stroke-width")).toBe("2");
  });

  it("lets an explicit fill and stroke-width through", () => {
    const host = mount(() => <MapPin fill="currentColor" stroke-width={3} />);
    const svg = host.querySelector("svg")!;
    expect(svg.getAttribute("fill")).toBe("currentColor");
    expect(svg.getAttribute("stroke-width")).toBe("3");
  });
});
