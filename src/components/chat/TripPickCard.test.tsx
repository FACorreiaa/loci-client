// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createComponent, createSignal, flush } from "solid-js";
import { render } from "@solidjs/web";
import { create } from "@bufbuild/protobuf";
import { TripCandidateSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import TripPickCard, { type TripPickCardProps } from "./TripPickCard";

const candidates = [
  create(TripCandidateSchema, {
    tripId: "t1",
    title: "Lisbon",
    cityName: "Lisbon",
    dayCount: 3,
    savedAt: { seconds: 1_764_000_000n, nanos: 0 },
  }),
  create(TripCandidateSchema, {
    tripId: "t2",
    title: "Porto weekend",
    cityName: "Porto",
    dayCount: 1,
  }),
];

let host: HTMLElement | undefined;
let dispose: (() => void) | undefined;
const onPick = vi.fn();
const mount = (over: Partial<TripPickCardProps> = {}) => {
  dispose?.();
  host?.remove();
  host = document.createElement("div");
  document.body.appendChild(host);
  const props: TripPickCardProps = {
    title: "You have two trips this could be. Which one?",
    candidates,
    onPick,
    ...over,
  };
  dispose = render(() => createComponent(TripPickCard, props), host);
};
const text = () => host!.textContent ?? "";
const rows = () => [...host!.querySelectorAll<HTMLButtonElement>('[data-testid="trip-pick-row"]')];

beforeEach(() => {
  // The host takes the pick.
  onPick.mockReturnValue(true);
  mount();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host?.remove();
  host = undefined;
  onPick.mockReset();
});

describe("TripPickCard", () => {
  it("shows the server's title and one row per trip", () => {
    expect(host!.querySelector('[data-testid="trip-pick"]')).not.toBeNull();
    expect(text()).toContain("You have two trips this could be. Which one?");
    expect(rows()).toHaveLength(2);
    expect(text()).toContain("Porto weekend");
  });

  it("rows read city, days and Saved or Draft", () => {
    expect(text()).toContain("Lisbon · 3 days · Saved");
    expect(text()).toContain("Porto · 1 day · Draft");
  });

  it("a pick is sent once and disables the rows", () => {
    rows()[0].click();
    rows()[0].click();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith("t1");
  });

  it("a pick the host refuses leaves the rows usable", () => {
    // The host has a request open: it takes nothing yet.
    onPick.mockReturnValueOnce(false);
    rows()[0].click();
    rows()[1].click();
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenLastCalledWith("t2");
  });

  it("shows what was picked", () => {
    mount({ pickedTripId: "t1" });
    expect(text()).toContain("You picked Lisbon.");
    expect(rows().every((r) => r.disabled)).toBe(true);
  });

  it("opens again when the host clears the pick, so another trip can be chosen", () => {
    const [picked, setPicked] = createSignal<string | undefined>(undefined);
    dispose?.();
    host!.innerHTML = "";
    dispose = render(
      () =>
        createComponent(TripPickCard, {
          title: "Which one?",
          candidates,
          onPick: (id: string) => {
            onPick(id);
            setPicked(id);
            return true;
          },
          get pickedTripId() {
            return picked();
          },
        }),
      host!,
    );
    rows()[0].click();
    flush();
    expect(rows().every((r) => r.disabled)).toBe(true);
    // The pick failed (the trip was deleted meanwhile): the host clears it.
    setPicked(undefined);
    flush();
    expect(rows().every((r) => !r.disabled)).toBe(true);
    rows()[1].click();
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenLastCalledWith("t2");
  });

  it("falls back to the title when the server sent none", () => {
    mount({ title: "" });
    expect(text()).toContain("Which trip do you mean?");
  });
});
