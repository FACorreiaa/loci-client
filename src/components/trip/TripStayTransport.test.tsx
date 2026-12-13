// @vitest-environment happy-dom
//
// Each stay tells the page how its city's days begin from the hotel, and takes
// that back when it goes.

import { render } from "@solidjs/web";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
vi.mock("~/lib/connect-transport", () => ({ transport: {} }));
vi.mock("~/lib/analytics", () => ({ capture: vi.fn() }));

interface Answer {
  stayName: string;
  dayStarts: { dayId: string }[];
  stops: never[];
  attribution: string;
}
let answer: () => Answer | undefined;
vi.mock("~/lib/api/trip-plan", async (orig) => ({
  ...(await orig<typeof import("~/lib/api/trip-plan")>()),
  useStayTransport: () => ({
    isPending: false,
    isError: false,
    isPlaceholderData: false,
    get data() {
      return answer();
    },
  }),
}));
import { TripStayTransport } from "./StayTransportSection";

const starts = (...ids: string[]): Answer => ({
  stayName: "Verdi 254",
  dayStarts: ids.map((dayId) => ({ dayId })),
  stops: [],
  attribution: "",
});

let dispose: (() => void) | undefined;
beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
});

/** The page's side, as TripOverview keeps it: one signal, a list for each city. */
const mount = () => {
  const [data, setData] = createSignal<Answer | undefined>(starts("d1"));
  answer = data;
  const [city, setCity] = createSignal("Barcelona");
  const [shown, setShown] = createSignal(true);
  const [all, setAll] = createSignal<Record<string, string[]>>({});
  const host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(
    () => (
      <Show when={shown()}>
        <TripStayTransport
          tripId="t1"
          cityName={city()}
          stayName="Verdi 254"
          version={1n}
          source="trip"
          onDayStarts={(name, list) =>
            setAll((prev) => {
              const next = { ...prev };
              if (list) next[name] = list.map((s) => s.dayId);
              else delete next[name];
              return next;
            })
          }
        />
      </Show>
    ),
    host,
  );
  flush();
  return { setData, setCity, setShown, all };
};

describe("TripStayTransport's day starts", () => {
  it("are kept through an update", () => {
    const h = mount();
    expect(h.all()).toEqual({ Barcelona: ["d1"] });
    h.setData(starts("d1", "d2"));
    flush();
    expect(h.all()).toEqual({ Barcelona: ["d1", "d2"] });
  });

  it("move with the stay to another city", () => {
    const h = mount();
    h.setCity("Girona");
    flush();
    expect(h.all()).toEqual({ Girona: ["d1"] });
  });

  // Solid 2.0.5 refuses a signal write made from `onCleanup`, and the page's
  // callback is one.
  it("are taken back when the stay goes", () => {
    const h = mount();
    h.setShown(false);
    expect(() => flush()).not.toThrow();
    expect(h.all()).toEqual({});
  });
});
