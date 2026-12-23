// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// Head tags need a MetaProvider; the page body is what is under test.
vi.mock("@solidjs/meta", () => ({ Link: () => null, Title: () => null, Meta: () => null }));

import About from "./about";

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = "";
});

describe("/about", () => {
  // Not decoration: the licence of the data requires all three.
  it("credits GeoNames, links its licence and says the data was adapted", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    dispose = render(() => <About />, root);

    const credit = root.querySelector('section[aria-labelledby="data-sources"]');
    expect(credit?.querySelector('a[href="https://www.geonames.org"]')?.textContent).toBe(
      "GeoNames",
    );
    expect(
      credit?.querySelector('a[href="https://creativecommons.org/licenses/by/4.0/"]'),
    ).not.toBeNull();
    expect(credit?.textContent?.replace(/\s+/g, " ")).toContain(
      "Town and country names come from GeoNames, adapted for Lugarly and used under CC BY 4.0.",
    );
  });
});
