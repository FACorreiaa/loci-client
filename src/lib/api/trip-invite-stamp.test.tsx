// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const h = vi.hoisted(() => ({ invite: {} as Record<string, unknown> }));

vi.mock("~/lib/api/trip-members", () => ({
  useTripInvite: () => ({ isPending: false, isSuccess: true, isError: false, data: h.invite }),
  useAcceptTripInvite: () => ({ isPending: false, isError: false, mutate: async () => {} }),
}));
vi.mock("~/lib/api/entitlements", () => ({ useTripStampShown: () => () => true }));
vi.mock("~/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: () => true, isLoading: () => false, user: () => null }),
}));
vi.mock("@solidjs/router", () => ({
  useParams: () => ({ code: "inv1" }),
  useNavigate: () => () => {},
}));
vi.mock("@solidjs/meta", () => ({ Title: () => null, Meta: () => null }));

import TripInvitePage from "~/routes/j/[code]";

let host: HTMLElement;
let dispose: () => void;
const open = async () => {
  dispose = render(() => <TripInvitePage />, host);
  await new Promise((r) => setTimeout(r, 60));
};

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  h.invite = {
    title: "Rome",
    cities: ["Rome"],
    members: [],
    owner: { displayName: "Ana" },
    joinable: true,
    alreadyMember: false,
    role: "co_planner",
    everyStop: false,
    walkVisits: 0,
  };
});
afterEach(() => {
  dispose();
  host.remove();
});

describe("the invite page's Finished stamp", () => {
  it("shows on a finished trip", async () => {
    Object.assign(h.invite, { finishedAt: "2026-03-03T12:00:00.000Z", walkVisits: 2 });
    await open();
    expect(host.textContent).toMatch(/finished 3 mar/i);
    expect(host.textContent).toMatch(/2 visits/i);
  });

  it("is absent while the trip is still going", async () => {
    await open();
    expect(host.textContent).toContain("Rome");
    expect(host.textContent).not.toMatch(/finished/i);
  });
});
