// @vitest-environment happy-dom
import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("~/components/trip/AddToTripButton", () => ({
  default: () => <button type="button">Add to trip</button>,
}));
vi.mock("~/components/shared/FavoriteButton", () => ({ default: () => <span /> }));
vi.mock("~/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: () => true }) }));
vi.mock("~/contexts/LocaleContext", () => ({ useLocale: () => ({ t: (k: string) => k }) }));
vi.mock("~/lib/api/place-intelligence", () => ({
  useGetPlaceFacts: () => ({ data: undefined }),
}));

import DetailedItemModal from "./DetailedItemModal";

const base = {
  id: "p1",
  name: "Alfama",
  latitude: 38.7,
  longitude: -9.1,
} as const;

let host: HTMLDivElement;
let dispose: () => void;
const open = (item: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  host = document.createElement("div");
  document.body.appendChild(host);
  dispose = render(
    () => <DetailedItemModal isOpen onClose={() => {}} item={item as never} {...extra} />,
    host,
  );
};
const hasAdd = () => host.textContent?.includes("Add to trip") ?? false;

afterEach(() => {
  dispose();
  host.remove();
});

describe("DetailedItemModal add to trip", () => {
  it("offers it for a place", () => {
    open({ ...base, type: "poi" });
    expect(hasAdd()).toBe(true);
  });

  it("hides it for a hotel", () => {
    open({ ...base, type: "hotel" });
    expect(hasAdd()).toBe(false);
  });

  it("hides it when the place is already on a trip", () => {
    open({ ...base, type: "poi" }, { hideAddToTrip: true });
    expect(hasAdd()).toBe(false);
  });
});
