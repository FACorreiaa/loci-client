// @vitest-environment happy-dom
//
// A page's <Title> has to reach document.title with an Accordion on the page.
//
// It did not on /globe: `useHead` in @solidjs/web 2.0.5 finds the element to
// write with `document.querySelector("title")`, which also matches an SVG
// <title> in the body. With no <title> in <head> yet, the page title was
// written into the trigger chevron's <title>Arrow</title> and the tab stayed
// untitled. Two things keep that from happening, and each is pinned here: the
// chevron carries no <title>, and index.html ships one in <head>, which comes
// first in document order whatever a page renders.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Title } from "@solidjs/meta";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "./accordion";

let host: HTMLDivElement;
let dispose: (() => void) | undefined;

// The head registry applies tags in a microtask after the render.
const headFlush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  // The bare document the app had: nothing in <head> for useHead to find.
  for (const el of document.querySelectorAll("title")) el.remove();
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

function Page() {
  const [expanded, setExpanded] = createSignal<string[]>([]);
  return (
    <>
      <Title>Global view · Lugarly</Title>
      <Accordion collapsible value={expanded()} onChange={setExpanded}>
        <AccordionItem value="activities">
          <AccordionTrigger>Activities</AccordionTrigger>
          <AccordionContent>body</AccordionContent>
        </AccordionItem>
      </Accordion>
    </>
  );
}

describe("Accordion beside a page <Title>", () => {
  it("leaves the page title to the document", async () => {
    dispose = render(() => <Page />, host);
    await headFlush();

    expect(host.querySelector("button")).not.toBeNull();
    expect(document.title).toBe("Global view · Lugarly");
    expect(document.head.querySelector("title")?.textContent).toBe("Global view · Lugarly");
  });

  it("renders no <title> of its own for useHead to mistake for the document's", () => {
    dispose = render(() => <Page />, host);

    expect(host.querySelector("title")).toBeNull();
    expect(host.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("index.html", () => {
  it("ships a <title> in <head>, ahead of any SVG <title> a page renders", () => {
    const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
    const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));

    expect(head).toMatch(/<title>[^<]+<\/title>/);
  });
});
