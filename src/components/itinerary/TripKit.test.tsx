// @vitest-environment happy-dom
//
// The range as a person uses it: the real component, the real inputs, and the
// .ics that comes out of Add to calendar.

// `settle` applies queued reactive writes: each simulated event below is its
// own turn for a real user, so its writes must land before the next one fires.
import { createSignal, flush as settle } from "solid-js";
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import TripKit from "./TripKit";
import type { TripStop } from "~/lib/trip-kit";

const fourDays: TripStop[] = [1, 2, 3, 4].flatMap((day) =>
  ["a", "b"].map((s) => ({
    name: `D${day}${s}`,
    day,
    latitude: 32.6 + day / 100,
    longitude: -16.9,
  })),
);

let host: HTMLDivElement;
let dispose: () => void;
let captured: Blob | null = null;

const mount = (stops: TripStop[] = fourDays) => {
  dispose = render(
    () => (
      <TripKit
        title="Funchal"
        cityName="Funchal"
        stops={stops}
        isPro={true}
        visible={true}
        startDate="2026-11-12"
      />
    ),
    host,
  );
};

const input = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`);
const pick = (id: string, value: string, event = "change") => {
  const el = input(id)!;
  el.value = value;
  el.dispatchEvent(new Event(event, { bubbles: true }));
  settle();
};
const routeDays = () =>
  [...host.querySelectorAll("ul li")].map((li) => li.querySelector("span")!.textContent);
const addToCalendar = () =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Add to calendar"))!;

beforeEach(() => {
  captured = null;
  host = document.createElement("div");
  document.body.appendChild(host);
  Object.assign(URL, {
    createObjectURL: (blob: Blob) => {
      captured = blob;
      return "blob:stub";
    },
    revokeObjectURL: () => {},
  });
});

afterEach(() => {
  dispose();
  host.remove();
});

describe("TripKit date range", () => {
  it("starts on every day", () => {
    mount();
    expect(input("trip-range-from")!.value).toBe("2026-11-12");
    expect(input("trip-range-to")!.value).toBe("2026-11-15");
    expect(routeDays()).toHaveLength(4);
  });

  it("offers no range on a one-day plan", () => {
    mount(fourDays.filter((s) => s.day === 1));
    expect(input("trip-range-from")).toBeNull();
    expect(input("trip-range-to")).toBeNull();
    expect(routeDays()).toHaveLength(1);
  });

  it("gives one route per selected day, under its true number and date", () => {
    mount();
    pick("trip-range-from", "2026-11-14");
    expect(routeDays()).toHaveLength(2);
    expect(routeDays()[0]).toContain("Day 3");
    expect(routeDays()[0]).toContain("14");
    expect(routeDays()[1]).toContain("Day 4");
  });

  it("exports only the selected days to the calendar", async () => {
    mount();
    pick("trip-range-from", "2026-11-13");
    pick("trip-range-to", "2026-11-14");
    addToCalendar().click();
    settle();
    const ics = await captured!.text();
    expect(ics).toContain("SUMMARY:D2a");
    expect(ics).toContain("SUMMARY:D3b");
    expect(ics).not.toContain("SUMMARY:D1a");
    expect(ics).not.toContain("SUMMARY:D4a");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261113");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261114");
    expect(ics).not.toContain("DTSTART;VALUE=DATE:20261115");
    expect(ics).toContain("Day 2");
    expect(ics).toContain("Day 3");
  });

  it("brings To along when From passes it", () => {
    mount();
    pick("trip-range-to", "2026-11-13");
    pick("trip-range-from", "2026-11-15");
    expect(input("trip-range-to")!.value).toBe("2026-11-15");
    expect(routeDays()).toHaveLength(1);
  });

  it("pulls typed dates back inside the trip", () => {
    mount();
    pick("trip-range-from", "2026-11-14");
    pick("trip-range-to", "2026-11-01");
    expect(input("trip-range-to")!.value).toBe("2026-11-14");
    pick("trip-range-to", "2026-12-25");
    expect(input("trip-range-to")!.value).toBe("2026-11-15");
  });

  it("puts a cleared field back rather than exporting a wrong range", () => {
    mount();
    pick("trip-range-from", "2026-11-14");
    pick("trip-range-from", "");
    expect(input("trip-range-from")!.value).toBe("2026-11-14");
    expect(routeDays()).toHaveLength(2);
  });

  it("keeps the same days when the start moves", () => {
    mount();
    pick("trip-range-from", "2026-11-13");
    pick("trip-range-to", "2026-11-14");
    pick("trip-start-date", "2026-12-01", "input");
    expect(input("trip-range-from")!.value).toBe("2026-12-02");
    expect(input("trip-range-to")!.value).toBe("2026-12-03");
    expect(routeDays()[0]).toContain("Day 2");
  });

  it("holds the calendar back while the start is cleared", () => {
    mount();
    pick("trip-start-date", "", "input");
    expect(addToCalendar().disabled).toBe(true);
    expect(input("trip-range-from")).toBeNull();
    expect(routeDays()).toHaveLength(4);
  });
});

const openNotes = (onCommit: (name: string, note: string) => void) => {
  dispose();
  dispose = render(
    () => (
      <TripKit
        title="Funchal"
        cityName="Funchal"
        stops={fourDays}
        isPro={true}
        visible={true}
        startDate="2026-11-12"
        onStopNoteCommit={onCommit}
      />
    ),
    host,
  );
  [...host.querySelectorAll("button")]
    .find((b) => b.textContent?.includes("Add notes to stops"))!
    .click();
  settle();
};
const type = (el: HTMLInputElement, value: string) => {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("TripKit note commits", () => {
  it("typing without blur sends nothing", () => {
    const calls: [string, string][] = [];
    openNotes((n, t) => calls.push([n, t]));
    type(input("note-D1a")!, "book ahead");
    expect(calls).toEqual([]);
  });

  it("blur commits the changed text once, and unchanged text sends nothing", () => {
    const calls: [string, string][] = [];
    openNotes((n, t) => calls.push([n, t]));
    const el = input("note-D1a")!;
    type(el, "book ahead");
    el.dispatchEvent(new Event("focusout", { bubbles: true }));
    el.dispatchEvent(new Event("focusout", { bubbles: true }));
    expect(calls).toEqual([["D1a", "book ahead"]]);
    const other = input("note-D1b")!;
    other.dispatchEvent(new Event("focusout", { bubbles: true }));
    expect(calls).toHaveLength(1);
  });
});

const mountControlled = (
  commit: (name: string, note: string) => boolean | Promise<boolean>,
  seed: Record<string, string> = {},
) => {
  dispose();
  dispose = render(() => {
    // As the page does: the parent mirrors every keystroke into stopNotes.
    const [notes, setNotes] = createSignal<Record<string, string>>(seed);
    return (
      <TripKit
        title="Funchal"
        cityName="Funchal"
        stops={fourDays}
        isPro={true}
        visible={true}
        startDate="2026-11-12"
        stopNotes={notes()}
        onStopNotesChange={setNotes}
        onStopNoteCommit={commit}
      />
    );
  }, host);
  [...host.querySelectorAll("button")]
    .find((b) => b.textContent?.includes("Add notes to stops"))!
    .click();
  settle();
};
const typeAndBlur = (id: string, value: string) => {
  const el = input(id)!;
  el.dispatchEvent(new Event("focusin", { bubbles: true }));
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("focusout", { bubbles: true }));
};
const afterTask = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("TripKit note commits on the real page wiring", () => {
  it("commits exactly once when typed and blurred, and not again unchanged", async () => {
    const calls: [string, string][] = [];
    mountControlled((n, t) => {
      calls.push([n, t]);
      return true;
    });
    typeAndBlur("note-D1a", "book ahead");
    await afterTask();
    typeAndBlur("note-D1a", "book ahead");
    await afterTask();
    expect(calls).toEqual([["D1a", "book ahead"]]);
  });

  it("measures the change against the seeded note", async () => {
    const calls: string[] = [];
    mountControlled(
      (_n, t) => {
        calls.push(t);
        return true;
      },
      { D1a: "old" },
    );
    typeAndBlur("note-D1a", "old");
    await afterTask();
    expect(calls).toEqual([]);
  });

  it("a failed send is retried by blurring again", async () => {
    let ok = false;
    const calls: string[] = [];
    mountControlled((_n, t) => {
      calls.push(t);
      return ok;
    });
    typeAndBlur("note-D1a", "x");
    await afterTask();
    ok = true;
    typeAndBlur("note-D1a", "x");
    await afterTask();
    typeAndBlur("note-D1a", "x");
    await afterTask();
    expect(calls).toEqual(["x", "x"]);
  });

  it("caps a note at 2000 characters", () => {
    mountControlled(() => true);
    expect(input("note-D1a")!.maxLength).toBe(2000);
  });

  it("propagates every input to the device, a cleared date included", () => {
    const seen: string[] = [];
    dispose();
    dispose = render(
      () => (
        <TripKit
          title="Funchal"
          cityName="Funchal"
          stops={fourDays}
          isPro={true}
          visible={true}
          startDate="2026-11-12"
          onStartDateChange={(d) => seen.push(d)}
        />
      ),
      host,
    );
    pick("trip-start-date", "", "input");
    expect(seen).toEqual([""]);
  });

  it("offers the start date to a server on change, not on every keystroke", () => {
    const dates: string[] = [];
    dispose();
    dispose = render(
      () => (
        <TripKit
          title="Funchal"
          cityName="Funchal"
          stops={fourDays}
          isPro={true}
          visible={true}
          startDate="2026-11-12"
          onStartDateCommit={(d) => dates.push(d)}
        />
      ),
      host,
    );
    pick("trip-start-date", "0002-11-12", "input");
    pick("trip-start-date", "2026-12-01", "input");
    expect(dates).toEqual([]);
    pick("trip-start-date", "0002-11-12", "change");
    expect(dates).toEqual([]);
    pick("trip-start-date", "2026-12-01", "change");
    expect(dates).toEqual(["2026-12-01"]);
  });
});

const mountSaved = (savedLabel?: string) => {
  dispose = render(
    () => (
      <TripKit
        title="Funchal"
        cityName="Funchal"
        stops={fourDays}
        isPro={true}
        visible={true}
        isSaved
        savedLabel={savedLabel}
      />
    ),
    host,
  );
};

describe("TripKit saved line", () => {
  it("says Saved on this device by default", () => {
    mountSaved();
    expect(host.textContent).toContain("Saved on this device");
  });

  it("a kept trip with no device copy is not called saved on this device", () => {
    mountSaved("Saved to your trips");
    expect(host.textContent).toContain("Saved to your trips");
    expect(host.textContent).not.toContain("on this device");
  });
});
