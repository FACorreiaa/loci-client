// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
vi.mock("@/lib/api", () => ({ chatService: {} }));
vi.mock("~/lib/connect-transport", () => ({ transport: {} }));
const capture = vi.fn();
vi.mock("~/lib/analytics", () => ({ capture: (...a: unknown[]) => capture(...a) }));
import { createComponent } from "solid-js";
import { render } from "@solidjs/web";
import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { ActionProposalSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/chat/chat_pb.js";
import { TripDraftSchema } from "@buf/loci_loci-proto.bufbuild_es/loci/trip/trip_pb.js";
import TripActionCard, { type TripActionCardProps } from "./TripActionCard";
import type { TripActionApi } from "~/lib/api/trip-actions";

const flush = () => new Promise((r) => setTimeout(r, 0));
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  document.body.innerHTML = "";
});

const hotels = create(ActionProposalSchema, {
  id: "p1",
  tripId: "t1",
  summary: "4★ hotels in Lisbon: pick one to stay at.",
  action: {
    kind: { case: "searchHotels", value: { cityName: "Lisbon", minStars: 4, maxStars: 4 } },
  },
  options: [
    {
      label: "Hotel Avenida · 4★",
      choice: { case: "stay", value: { cityName: "Lisbon", name: "Hotel Avenida" } },
    },
    {
      label: "Lisboa Plaza · 4★",
      choice: { case: "stay", value: { cityName: "Lisbon", name: "Lisboa Plaza" } },
    },
  ],
});
const dates = create(ActionProposalSchema, {
  id: "p2",
  tripId: "t1",
  summary: "Set the trip's dates to 12 Nov – 17 Nov 2026.",
  action: { kind: { case: "setDates", value: { startDate: "2026-11-12", endDate: "2026-11-17" } } },
});
const flight = create(ActionProposalSchema, {
  id: "p3",
  tripId: "t1",
  summary: "Flights New York → Lisbon",
  action: { kind: { case: "searchFlights", value: { departDate: "2026-11-12" } } },
  options: [
    {
      label: "Save this flight search",
      choice: {
        case: "flight",
        value: {
          origin: { name: "New York" },
          destination: { name: "Lisbon" },
          departDate: "2026-11-12",
          links: [
            { provider: "google_flights", label: "Google Flights", url: "https://g.example" },
          ],
        },
      },
    },
  ],
});

const api = (over: Partial<TripActionApi> = {}): TripActionApi => ({
  apply: vi.fn(async () => ({
    trip: create(TripDraftSchema, { id: "t1", title: "Lisbon", version: 4n }),
  })),
  dismiss: vi.fn(async () => {}),
  ...over,
});

const mount = (props: TripActionCardProps) => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(() => createComponent(TripActionCard, props), host);
  return host;
};
const byId = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe("TripActionCard", () => {
  it("a co-planner's card is a suggestion: no Confirm, only Take back", async () => {
    const a = api();
    const onDismissed = vi.fn();
    const swap = create(ActionProposalSchema, {
      id: "p9",
      tripId: "t1",
      summary: "Swap Alfama for Pastéis de Belém on day 1.",
      action: { kind: { case: "replaceStop", value: { stopId: "s1" } } },
    });
    const host = mount({
      proposal: swap,
      baseVersion: 3n,
      suggestion: true,
      onApplied: vi.fn(),
      onDismissed,
      api: a,
    });
    expect(host.textContent).toContain("Sent to the trip's planner");
    expect(byId(host, "trip-action-confirm")).toBeNull();
    const back = byId(host, "trip-action-dismiss")!;
    expect(back.textContent).toContain("Take back");
    back.click();
    await flush();
    expect(a.dismiss).toHaveBeenCalledWith("p9");
    expect(onDismissed).toHaveBeenCalled();
  });

  it("a pick-one card applies the chosen option with the trip's version", async () => {
    const a = api();
    const onApplied = vi.fn();
    const host = mount({
      proposal: hotels,
      baseVersion: 3n,
      onApplied,
      onDismissed: vi.fn(),
      api: a,
    });
    expect(host.textContent).toContain("4★ hotels in Lisbon");
    expect(byId(host, "trip-action-confirm")).toBeNull();
    (host.querySelectorAll('[data-testid="trip-action-option"]')[1] as HTMLElement).click();
    await flush();
    expect(a.apply).toHaveBeenCalledWith("p1", 1, 3n);
    expect(onApplied.mock.calls[0][0].version).toBe(4n);
  });

  it("a choose_stay card is a pick-one too: the compared hotels, no Confirm", async () => {
    const a = api();
    const compared = create(ActionProposalSchema, {
      id: "p7",
      tripId: "t1",
      summary: "Pick where to stay in Barcelona.",
      action: { kind: { case: "chooseStay", value: { cityName: "Barcelona", reportId: "r1" } } },
      options: [
        {
          label: "Verdi 254",
          choice: { case: "stay", value: { cityName: "Barcelona", name: "Verdi 254" } },
        },
        {
          label: "Barcelona City North",
          choice: { case: "stay", value: { cityName: "Barcelona", name: "Barcelona City North" } },
        },
      ],
    });
    const host = mount({
      proposal: compared,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      api: a,
    });
    expect(byId(host, "trip-action-confirm")).toBeNull();
    const options = host.querySelectorAll('[data-testid="trip-action-option"]');
    expect(options).toHaveLength(2);
    (options[0] as HTMLElement).click();
    await flush();
    expect(a.apply).toHaveBeenCalledWith("p7", 0, 3n);
  });

  it("a write card confirms with no option", async () => {
    const a = api();
    const host = mount({
      proposal: dates,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      api: a,
    });
    byId(host, "trip-action-confirm")!.click();
    await flush();
    expect(a.apply).toHaveBeenCalledWith("p2", undefined, 3n);
  });

  it("a flight card shows its links and saves option 0", async () => {
    const a = api();
    const host = mount({
      proposal: flight,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      api: a,
    });
    expect(host.querySelector('a[href="https://g.example"]')).not.toBeNull();
    byId(host, "trip-action-confirm")!.click();
    await flush();
    expect(a.apply).toHaveBeenCalledWith("p3", 0, 3n);
  });

  it("a flight card counts a partner link click as source chat", () => {
    capture.mockReset();
    const host = mount({
      proposal: flight,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      api: api(),
    });
    const a = host.querySelector<HTMLAnchorElement>('a[href="https://g.example"]')!;
    a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(capture).toHaveBeenCalledWith("flight_link_clicked", {
      source: "chat",
      provider: "google_flights",
    });
  });

  it("a stale trip keeps the card and says why", async () => {
    const a = api({
      apply: vi.fn(async () => {
        throw new ConnectError("trip version conflict", Code.FailedPrecondition);
      }),
    });
    const onApplied = vi.fn();
    const host = mount({
      proposal: dates,
      baseVersion: 3n,
      onApplied,
      onDismissed: vi.fn(),
      api: a,
    });
    byId(host, "trip-action-confirm")!.click();
    await flush();
    expect(onApplied).not.toHaveBeenCalled();
    expect(byId(host, "trip-action-error")?.textContent).toContain("changed");
  });

  it("Not now dismisses on the server", async () => {
    const a = api();
    const onDismissed = vi.fn();
    const host = mount({
      proposal: dates,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed,
      api: a,
    });
    byId(host, "trip-action-dismiss")!.click();
    await flush();
    expect(a.dismiss).toHaveBeenCalledWith("p2");
    expect(onDismissed).toHaveBeenCalled();
  });

  it("a pick-one card with no options has nothing to confirm", () => {
    const empty = create(ActionProposalSchema, {
      id: "p4",
      summary: "No 5★ hotels found near Lisbon.",
      action: {
        kind: { case: "searchHotels", value: { cityName: "Lisbon", minStars: 5, maxStars: 5 } },
      },
    });
    const host = mount({
      proposal: empty,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      api: api(),
    });
    expect(byId(host, "trip-action-confirm")).toBeNull();
    expect(byId(host, "trip-action-option")).toBeNull();
    expect(byId(host, "trip-action-dismiss")).not.toBeNull();
  });
});

describe("TripActionCard recovery", () => {
  it("a version conflict tells the page to refetch the trip", async () => {
    const a = api({
      apply: vi.fn(async () => {
        throw new ConnectError("trip version conflict", Code.FailedPrecondition);
      }),
    });
    const onConflict = vi.fn();
    const host = mount({
      proposal: dates,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      onConflict,
      api: a,
    });
    byId(host, "trip-action-confirm")!.click();
    await flush();
    expect(onConflict).toHaveBeenCalledWith("t1");
  });

  it("a conflict is known by its code, whatever its words", async () => {
    const onConflict = vi.fn();
    const host = mount({
      proposal: dates,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      onConflict,
      api: api({
        apply: vi.fn(async () => {
          throw new ConnectError("the trip changed meanwhile", Code.FailedPrecondition);
        }),
      }),
    });
    byId(host, "trip-action-confirm")!.click();
    await flush();
    expect(onConflict).toHaveBeenCalledWith("t1");
  });

  it("a NotFound is not a conflict, even when it mentions a version", async () => {
    const onConflict = vi.fn();
    const host = mount({
      proposal: dates,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      onConflict,
      api: api({
        apply: vi.fn(async () => {
          throw new ConnectError("no such trip version", Code.NotFound);
        }),
      }),
    });
    byId(host, "trip-action-confirm")!.click();
    await flush();
    expect(onConflict).not.toHaveBeenCalled();
  });

  it("waits for the trip before anything can be applied", () => {
    const host = mount({
      proposal: hotels,
      baseVersion: undefined,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      api: api(),
    });
    expect(
      (host.querySelectorAll('[data-testid="trip-action-option"]')[0] as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    const host2 = mount({
      proposal: dates,
      baseVersion: undefined,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      api: api(),
    });
    const confirm = byId(host2, "trip-action-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(confirm.textContent).toContain("Loading trip");
  });

  it("only https links are shown", () => {
    const bad = create(ActionProposalSchema, {
      id: "p5",
      tripId: "t1",
      summary: "Flights A → B",
      action: { kind: { case: "searchFlights", value: { departDate: "2026-11-12" } } },
      options: [
        {
          label: "Save this flight search",
          choice: {
            case: "flight",
            value: {
              origin: { name: "A" },
              destination: { name: "B" },
              departDate: "2026-11-12",
              links: [
                { provider: "x", label: "Evil", url: "javascript:alert(1)" },
                { provider: "g", label: "Google Flights", url: "https://g.example" },
              ],
            },
          },
        },
      ],
    });
    const host = mount({
      proposal: bad,
      baseVersion: 3n,
      onApplied: vi.fn(),
      onDismissed: vi.fn(),
      api: api(),
    });
    expect(host.querySelectorAll("a")).toHaveLength(1);
    expect(host.querySelector("a")!.getAttribute("href")).toBe("https://g.example");
  });
});

const replan = create(ActionProposalSchema, {
  id: "p8",
  tripId: "t1",
  summary: "",
  action: { kind: { case: "replacePlan", value: { dayCount: 3, stopCount: 12 } } },
});
const mountWith = (proposal: TripActionCardProps["proposal"], a: TripActionApi) =>
  mount({ proposal, baseVersion: 3n, onApplied: vi.fn(), onDismissed: vi.fn(), api: a });

describe("TripActionCard replace_plan and the re-plan limit", () => {
  it("replace_plan: its own buttons and the count fallback", () => {
    const host = mountWith(replan, api());
    expect(host.textContent).toContain("Replace your plan with this: 3 days, 12 stops.");
    expect(host.textContent).toContain("You can get your current plan back from History.");
    expect(byId(host, "trip-action-confirm")!.textContent).toBe("Replace plan");
    expect(byId(host, "trip-action-dismiss")!.textContent).toBe("Keep my plan");
  });

  it("replace_plan shows the server's summary when it sent one", () => {
    const host = mountWith(
      create(ActionProposalSchema, { ...replan, summary: "Replace your plan with the Porto one." }),
      api(),
    );
    expect(host.textContent).toContain("Replace your plan with the Porto one.");
    expect(host.textContent).not.toContain("3 days, 12 stops");
  });

  it("any other error keeps its own words and shows no Pro plans link", async () => {
    const host = mountWith(
      dates,
      api({
        apply: vi.fn(async () => {
          throw new ConnectError("gone", Code.NotFound);
        }),
      }),
    );
    byId(host, "trip-action-confirm")!.click();
    await flush();
    expect(byId(host, "trip-action-error")!.textContent).toBe(
      "This suggestion is no longer available.",
    );
    expect(byId(host, "trip-action-plans")).toBeNull();
  });

  it("the re-plan limit stays on the card with Pro plans and Confirm enabled", async () => {
    const limit = new ConnectError(
      "You've used today's 3 AI re-plans. Try again tomorrow.",
      Code.ResourceExhausted,
      new Headers({ "x-loci-quota-reason": "replan_daily_limit" }),
    );
    const onApplied = vi.fn();
    const regen = create(ActionProposalSchema, {
      id: "p6",
      tripId: "t1",
      summary: "Re-plan day 2 around the museums.",
      action: { kind: { case: "regenerateDays", value: {} } },
    });
    const host = mount({
      proposal: regen,
      baseVersion: 3n,
      onApplied,
      onDismissed: vi.fn(),
      api: api({
        apply: vi.fn(async () => {
          throw limit;
        }),
      }),
    });
    byId(host, "trip-action-confirm")!.click();
    await flush();
    expect(onApplied).not.toHaveBeenCalled();
    expect(byId(host, "trip-action-error")!.textContent).toContain(
      "You've used today's 3 AI re-plans. Try again tomorrow.",
    );
    expect(byId(host, "trip-action-plans")!.getAttribute("href")).toBe("/pricing");
    expect((byId(host, "trip-action-confirm") as HTMLButtonElement).disabled).toBe(false);
  });
});
