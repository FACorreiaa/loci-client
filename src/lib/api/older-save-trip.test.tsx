// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const h = vi.hoisted(() => ({
  answer: undefined as unknown as () => Promise<{ tripId: string }>,
  save: undefined as unknown,
  saveError: undefined as Error | undefined,
  search: {} as Record<string, string>,
  navigate: undefined as unknown as ReturnType<typeof import("vite-plus/test").vi.fn>,
}));

vi.mock("@connectrpc/connect", async (orig) => ({
  ...(await orig<typeof import("@connectrpc/connect")>()),
  createClient: () => ({
    convertItineraryToTrip: () => h.answer(),
    getItinerary: async () => {
      if (h.saveError) throw h.saveError;
      return { itinerary: h.save };
    },
  }),
}));
vi.mock("~/lib/connect-transport", () => ({ transport: {} }));
vi.mock("@solidjs/router", () => ({
  useParams: () => ({ id: "c1" }),
  useSearchParams: () => [h.search, () => {}],
  useNavigate: () => h.navigate,
}));
vi.mock("~/components/ShareMenu", () => ({ ShareMenu: () => null }));

import SavedItineraryPage from "~/routes/itinerary/saved/[id]";

let host: HTMLElement;
let dispose: () => void;

const open = async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  dispose = render(
    () => (
      <QueryClientProvider client={qc}>
        <SavedItineraryPage />
      </QueryClientProvider>
    ),
    host,
  );
  await new Promise((r) => setTimeout(r, 30));
};

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  h.search = {};
  h.save = { id: "c1", title: "Porto weekend", tags: [], description: "Two days" };
  h.saveError = undefined;
  h.navigate = vi.fn();
});
afterEach(() => {
  dispose();
  host.remove();
});

describe("opening an older save", () => {
  it("goes to the trip it became, and shows nothing of the old page on the way", async () => {
    h.answer = async () => ({ tripId: "t9" });
    await open();
    expect(h.navigate).toHaveBeenCalledExactlyOnceWith("/trips/t9", { replace: true });
    expect(host.textContent).not.toContain("Porto weekend");
  });

  it("stays on the save when it has no trip", async () => {
    h.answer = async () => ({ tripId: "" });
    await open();
    expect(h.navigate).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Porto weekend");
  });

  it("stays on the save when the server cannot convert it", async () => {
    h.answer = async () => {
      throw new ConnectError("no such method", Code.Unimplemented);
    };
    await open();
    expect(h.navigate).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Porto weekend");
  });

  it("opens the copy on this device when there is no trip, even with no connection", async () => {
    h.search = { copy: "s1", city: "São Paulo" };
    h.saveError = new Error("offline");
    h.answer = async () => {
      throw new TypeError("Failed to fetch");
    };
    await open();
    expect(h.navigate).toHaveBeenCalledExactlyOnceWith(
      "/itinerary?sessionId=s1&cityName=S%C3%A3o%20Paulo&domain=itinerary",
      { replace: true },
    );
  });

  it("waits, without the old page, while the server is asked", async () => {
    h.answer = () => new Promise(() => {});
    await open();
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(host.textContent).not.toContain("Porto weekend");
  });
});
