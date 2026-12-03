// @vitest-environment happy-dom
import { flush, type Component } from "solid-js";
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import MapFrame from "./MapFrame";

type Chunk = { default: Component<{ label: string }> };

const FakeMap: Component<{ label: string }> = (props) => <div data-testid="map">{props.label}</div>;
const GONE = new TypeError("Failed to fetch dynamically imported module: /assets/Map-abc.js");

let host: HTMLDivElement;
let dispose: (() => void) | undefined;
let reload: ReturnType<typeof vi.fn>;

const mount = (load: () => Promise<Chunk>) => {
  dispose = render(
    () => (
      <div>
        <MapFrame load={load}>{(Map) => <Map label="the map" />}</MapFrame>
        <ul data-testid="list">
          <li>Sagrada Família</li>
        </ul>
      </div>
    ),
    host,
  );
  flush();
};
const map = () => host.querySelector('[data-testid="map"]');
const retry = () =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Try again"));

beforeEach(() => {
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  reload = vi.fn();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: Object.assign({}, window.location, { reload }),
  });
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  vi.restoreAllMocks();
});

describe("MapFrame", () => {
  it("draws the map once its code has loaded", async () => {
    mount(async () => ({ default: FakeMap }));
    await vi.waitFor(() => {
      flush();
      expect(map()?.textContent).toBe("the map");
    });
  });

  it("keeps the list when the map's code cannot be fetched, and says so", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mount(() => Promise.reject(GONE));
    await vi.waitFor(() => {
      flush();
      expect(retry()).toBeDefined();
    });
    expect(map()).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Map unavailable");
    // The rest of the screen is untouched, and nothing reloaded the page.
    expect(host.querySelector('[data-testid="list"]')?.textContent).toContain("Sagrada Família");
    expect(reload).not.toHaveBeenCalled();
  });

  it("fetches the map again on Try again", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    let calls = 0;
    mount(() => {
      calls++;
      return calls === 1 ? Promise.reject(GONE) : Promise.resolve({ default: FakeMap });
    });
    await vi.waitFor(() => {
      flush();
      expect(retry()).toBeDefined();
    });
    retry()!.click();
    await vi.waitFor(() => {
      flush();
      expect(map()?.textContent).toBe("the map");
    });
    expect(calls).toBe(2);
    expect(retry()).toBeUndefined();
  });

  it("shows the note again when Try again fails too", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    let calls = 0;
    mount(() => {
      calls++;
      return Promise.reject(GONE);
    });
    await vi.waitFor(() => {
      flush();
      expect(retry()).toBeDefined();
    });
    retry()!.click();
    await vi.waitFor(() => {
      flush();
      expect(calls).toBe(2);
      expect(retry()).toBeDefined();
    });
    expect(host.querySelector('[data-testid="list"]')).not.toBeNull();
  });
});
