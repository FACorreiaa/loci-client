// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// The server's switch, as a signal a test can flip.
vi.mock("~/lib/api/entitlements", async () => {
  const { createSignal } = await import("solid-js");
  const { Code, ConnectError } = await import("@connectrpc/connect");
  const [on, setOn] = createSignal(true);
  return {
    useFixMyDay: () => () => on(),
    noteFixMyDayOff: (_qc: unknown, err: unknown) => {
      if (!(err instanceof ConnectError) || err.code !== Code.Unimplemented) return false;
      setOn(false);
      return true;
    },
    setOn,
  };
});

// Undo's state, as a signal; apply stays real so a toast would show.
vi.mock("~/lib/trips/apply-trip-edit", async (importOriginal) => {
  const real = await importOriginal<typeof import("~/lib/trips/apply-trip-edit")>();
  const { createSignal } = await import("solid-js");
  const [status, setStatus] = createSignal("idle");
  return {
    ...real,
    undoStatus: () => status(),
    undoTripEdit: vi.fn(async () => {}),
    setStatus,
  };
});

import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  FixChangeKind,
  FixDayResponseSchema,
  TripPace,
  type FixDayResponse,
} from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createComponent, createSignal, flush } from "solid-js";
import { render } from "@solidjs/web";
import * as entitlements from "~/lib/api/entitlements";
import type { Trip, TripStop } from "~/lib/api/trips";
import { FIX_COPY } from "~/lib/fixday/copy";
import type { FixRole } from "~/lib/fixday/eligible";
import { QUOTA_REASON_HEADER } from "~/lib/quota-error";
import { dismissToast, toasts } from "~/lib/toast-store";
import * as applyTripEdit from "~/lib/trips/apply-trip-edit";
import type { UndoStatus } from "~/lib/trips/apply-trip-edit";
import FixChips, { useFixDay, type FixChipsProps, type FixDayController } from "./FixChips";

const setOn = (entitlements as unknown as { setOn: (v: boolean) => void }).setOn;
const setStatus = (applyTripEdit as unknown as { setStatus: (s: UndoStatus) => void }).setStatus;
const undoTripEdit = vi.mocked(applyTripEdit.undoTripEdit);

const stop = (id: string, orderIndex: number, startMinute: number) =>
  ({ id, poiId: "", name: `Stop ${id}`, notes: "", orderIndex, startMinute }) as TripStop;

const trip: Trip = {
  id: "t1",
  userId: "u1",
  cityName: "Lisbon",
  title: "Lisbon",
  constraints: { pace: TripPace.UNSPECIFIED, interests: [] },
  stays: [],
  flights: [],
  days: [{ id: "d1", dayNumber: 1, stops: [stop("s1", 0, 9 * 60), stop("s2", 1, 23 * 60)] }],
  version: 4n,
  createdAt: "",
  updatedAt: "",
};

/** The trip with these stops ticked done. */
const mark = (ids: string[]): Trip => ({
  ...trip,
  days: trip.days.map((d) => ({
    ...d,
    stops: d.stops.map((x) => (ids.includes(x.id) ? { ...x, mark: "done" as const } : x)),
  })),
});

const protoTrip = { id: "t1", title: "Lisbon", version: 5n, days: [{ id: "d1", dayNumber: 1 }] };

let host: HTMLElement | undefined;
let dispose: (() => void) | undefined;
let fix: FixDayController | undefined;
let setHostTrip: ((t: Trip) => void) | undefined;

afterEach(() => {
  dispose?.();
  host?.remove();
  host = undefined;
  dispose = undefined;
  fix = undefined;
  setOn(true);
  setStatus("idle");
  for (const id of toasts.map((t) => t.id)) dismissToast(id);
  undoTripEdit.mockClear();
});

const mount = (
  o: {
    role?: FixRole;
    online?: boolean;
    fixDay?: () => Promise<FixDayResponse>;
    propose?: () => Promise<unknown>;
    preset?: FixChipsProps["preset"];
    onTrip?: (t: Trip) => void;
  } = {},
) => {
  host = document.createElement("div");
  document.body.appendChild(host);
  const qc = new QueryClient();
  const Host = () => {
    // A signal, as a real host's trip is, so a stray untracked read would show.
    const [current, setCurrent] = createSignal(trip);
    setHostTrip = (t) => setCurrent(() => t);
    fix = useFixDay({
      trip: current,
      dayId: () => "d1",
      role: () => o.role ?? "owner",
      online: () => o.online ?? true,
      onTrip: o.onTrip,
      deps: {
        fixDay: o.fixDay ?? (async () => nothing),
        fetchTrip: async () => trip,
        propose: o.propose ?? (async () => ({})),
      },
    });
    return createComponent(FixChips, {
      get fix() {
        return fix!;
      },
      role: o.role ?? "owner",
      online: o.online ?? true,
      preset: o.preset,
    });
  };
  dispose = render(
    () =>
      createComponent(QueryClientProvider, {
        client: qc,
        get children() {
          return createComponent(Host, {});
        },
      }),
    host,
  );
  flush();
};

const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const chip = (c: string) => q(`fix-chip-${c}`) as HTMLButtonElement;
const settle = async () => {
  await new Promise((r) => setTimeout(r, 0));
  flush();
};

const nothing = create(FixDayResponseSchema, {
  priorVersion: 4n,
  appliedVersion: 4n,
  summary: "You're on time. Nothing to fix.",
});

describe("FixChips", () => {
  it("shows the four chips under the owner's label", () => {
    mount();
    expect(q("fix-chips")?.textContent).toContain(FIX_COPY.section);
    for (const c of ["running_late", "raining", "closed", "cut_one"] as const) {
      expect(chip(c).textContent).toBe(FIX_COPY.chips[c]);
      expect(chip(c).getAttribute("aria-pressed")).toBe("false");
      expect(chip(c).disabled).toBe(false);
    }
  });

  it("nothing to do shows the server text and raises no toast", async () => {
    mount();
    chip("running_late").click();
    flush();
    expect(chip("running_late").getAttribute("aria-pressed")).toBe("true");
    expect(host!.querySelector("[aria-live='polite']")?.textContent).toContain(FIX_COPY.working);
    expect(chip("raining").disabled).toBe(true);
    await settle();
    expect(q("fix-said")?.textContent).toContain("You're on time. Nothing to fix.");
    expect(q("fix-plans")).toBeNull();
    expect(toasts.length).toBe(0);
  });

  it("the cap shows the message and See Pro plans", async () => {
    mount({
      fixDay: async () => {
        throw new ConnectError(
          "You've used your 20 AI edits for today.",
          Code.ResourceExhausted,
          new Headers({ [QUOTA_REASON_HEADER]: "edit_daily_limit" }),
        );
      },
    });
    chip("raining").click();
    await settle();
    expect(q("fix-said")?.textContent).toContain("You've used your 20 AI edits for today.");
    const plans = q("fix-plans") as HTMLAnchorElement;
    expect(plans.getAttribute("href")).toBe("/pricing");
    expect(plans.textContent).toBe(FIX_COPY.plans);
  });

  it("offline disables every chip and says so", () => {
    mount({ online: false });
    for (const c of ["running_late", "raining", "closed", "cut_one"]) {
      expect(chip(c).disabled).toBe(true);
    }
    expect(host!.textContent).toContain(FIX_COPY.offline);
  });

  it("switch off renders nothing", () => {
    setOn(false);
    mount();
    expect(q("fix-chips")).toBeNull();
    expect(host!.textContent).toBe("");
  });

  it("an Unimplemented answer hides the chips but keeps the message", async () => {
    mount({
      fixDay: async () => {
        throw new ConnectError("no", Code.Unimplemented);
      },
    });
    chip("raining").click();
    await settle();
    expect(q("fix-chip-raining")).toBeNull();
    expect(q("fix-said")?.textContent).toContain(FIX_COPY.off);
  });

  it("the result row shows why lines, the unverified tag, Undo and Dismiss", async () => {
    const onTrip = vi.fn();
    mount({
      onTrip,
      fixDay: async () =>
        create(FixDayResponseSchema, {
          trip: protoTrip as never,
          priorVersion: 4n,
          appliedVersion: 5n,
          summary: "Moved your afternoon.",
          changes: [
            { kind: FixChangeKind.RETIMED, stopId: "s1", why: "Pushed back an hour." },
            {
              kind: FixChangeKind.REPLACED,
              stopId: "s2",
              newStopId: "s9",
              why: "Swapped for an indoor museum.",
              hoursUnverified: true,
            },
          ],
        }),
    });
    chip("raining").click();
    await settle();
    // The real apply wrote the fixed trip and handed it to the host once.
    expect(onTrip).toHaveBeenCalledTimes(1);
    expect(onTrip.mock.calls[0]?.[0]).toMatchObject({ id: "t1", version: 5n });
    const row = q("fix-result")!;
    expect(row.textContent).toContain("Moved your afternoon.");
    expect(row.textContent).toContain("Pushed back an hour.");
    expect(row.textContent).toContain("Swapped for an indoor museum.");
    const items = row.querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).not.toContain(FIX_COPY.hoursUnverified);
    expect(items[1].textContent).toContain(FIX_COPY.hoursUnverified);

    const undo = q("fix-undo") as HTMLButtonElement;
    expect(undo.textContent).toBe(FIX_COPY.undo);
    undo.click();
    expect(undoTripEdit).toHaveBeenCalledTimes(1);
    expect(undoTripEdit.mock.calls[0][1]).toMatchObject({ state: "applied", fix: true });

    setStatus("undone");
    flush();
    expect(q("fix-undo")).toBeNull();
    expect(row.textContent).toContain(FIX_COPY.undone);
    setStatus("stale");
    flush();
    expect(row.textContent).toContain(FIX_COPY.undoStaleFix);

    const close = row.querySelector<HTMLButtonElement>(`[aria-label="${FIX_COPY.dismiss}"]`)!;
    close.click();
    flush();
    expect(q("fix-result")).toBeNull();
  });

  it("an applied fix with no mapped change shows the summary and no empty list", async () => {
    mount({
      fixDay: async () =>
        create(FixDayResponseSchema, {
          trip: protoTrip as never,
          priorVersion: 4n,
          appliedVersion: 5n,
          summary: "Tidied your day.",
          changes: [{ kind: FixChangeKind.UNSPECIFIED, stopId: "s1", why: "?" }],
        }),
    });
    chip("cut_one").click();
    await settle();
    const row = q("fix-result")!;
    expect(row.textContent).toContain("Tidied your day.");
    expect(row.querySelector("ul")).toBeNull();
  });

  it("closed opens the picker; Fix it sends the picked stop", async () => {
    const sent: unknown[] = [];
    mount({
      fixDay: async () => {
        sent.push("x");
        return nothing;
      },
    });
    chip("closed").click();
    flush();
    const picker = q("fix-picker")!;
    expect(picker.textContent).toContain(FIX_COPY.pickerTitle);
    const radios = picker.querySelectorAll<HTMLInputElement>("input[type=radio]");
    expect(radios).toHaveLength(2);
    expect(sent).toHaveLength(0);
    radios[1].click();
    flush();
    const confirm = [...picker.querySelectorAll("button")].find(
      (b) => b.textContent === FIX_COPY.pickerConfirm,
    )!;
    confirm.click();
    await settle();
    expect(sent).toHaveLength(1);
    expect(q("fix-picker")).toBeNull();
  });

  it("a preset opens the picker once and sends nothing", async () => {
    const fixDay = vi.fn(async () => nothing);
    mount({ fixDay, preset: { chip: "closed", stopId: "s2" } });
    await settle();
    const picked = q("fix-picker")!.querySelector<HTMLInputElement>("input:checked");
    expect(picked?.value).toBe("s2");
    expect(fixDay).not.toHaveBeenCalled();
  });

  it("a co-planner sees 'Suggest a fix'", async () => {
    const propose = vi.fn(async () => ({}));
    mount({ role: "co_planner", propose });
    expect(q("fix-chips")?.textContent).toContain(FIX_COPY.suggest);
    expect(q("fix-chips")?.textContent).not.toContain(FIX_COPY.section);
    chip("raining").click();
    await settle();
    expect(propose).toHaveBeenCalledTimes(1);
    expect(q("fix-said")?.textContent).toContain(FIX_COPY.sent);
  });

  it("the picker follows ticks: a ticked stop leaves it, and with none left it closes", () => {
    mount();
    chip("closed").click();
    flush();
    const checked = () => q("fix-picker")?.querySelector<HTMLInputElement>("input:checked")?.value;
    q("fix-picker")!.querySelector<HTMLInputElement>("input[value=s1]")!.click();
    flush();
    expect(checked()).toBe("s1");
    setHostTrip!(mark(["s1"]));
    flush();
    expect(q("fix-picker")?.querySelectorAll("input[type=radio]")).toHaveLength(1);
    expect(checked()).toBe("s2");
    setHostTrip!(mark(["s1", "s2"]));
    flush();
    expect(q("fix-picker")).toBeNull();
    expect(chip("closed").getAttribute("aria-pressed")).toBe("false");
  });
});
