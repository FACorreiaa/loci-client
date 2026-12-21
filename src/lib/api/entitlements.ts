// Freemium entitlement counters via EntitlementService.GetEntitlements.
// Uses Connect JSON over the shared transport base URL until the BSR package
// ships EntitlementService (then switch to createClient like billing.ts).
import { Code, ConnectError } from "@connectrpc/connect";
import type { QueryClient } from "@tanstack/solid-query";
import { getAuthToken } from "../auth/tokens";
import { useAppQuery } from "./authed-query";

const API_BASE_URL = import.meta.env.VITE_CONNECT_BASE_URL || "http://localhost:8000";

export interface Entitlements {
  plan: string;
  listsUsed: number;
  listsLimit: number; // -1 = unlimited
  placesSaved: number;
  placesLimit: number; // -1 = unlimited
  advancedFilters: boolean;
  exportFull: boolean;
  /** The server's switch for Fix my day. The only one: no build or env flag. */
  fixMyDay: boolean;
  /** The server's switch for trip progress (Pick up, Finished stamp). The only one. */
  tripProgress: boolean;
}

export const entitlementsKey = ["entitlements"] as const;

export function mapEntitlements(raw: Record<string, unknown>): Entitlements {
  return {
    plan: typeof raw.plan === "string" ? raw.plan : "free",
    listsUsed: Number(raw.listsUsed ?? 0),
    listsLimit: Number(raw.listsLimit ?? 5),
    placesSaved: Number(raw.placesSaved ?? 0),
    placesLimit: Number(raw.placesLimit ?? 50),
    advancedFilters: Boolean(raw.advancedFilters),
    exportFull: Boolean(raw.exportFull),
    fixMyDay: Boolean(raw.fixMyDay),
    tripProgress: Boolean(raw.tripProgress),
  };
}

export async function fetchEntitlements(): Promise<Entitlements | null> {
  const token = getAuthToken();
  if (!token) return null;

  const res = await fetch(
    `${API_BASE_URL}/loci.entitlement.v1.EntitlementService/GetEntitlements`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: "{}",
    },
  );
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) {
    throw new Error(`GetEntitlements failed: ${res.status}`);
  }
  const data: Record<string, unknown> = await res.json();
  return mapEntitlements(data);
}

export function useEntitlements() {
  return useAppQuery(() => ({
    queryKey: entitlementsKey,
    queryFn: fetchEntitlements,
    staleTime: 60_000,
    retry: 1,
  }));
}

/**
 * Fix my day is on. False while loading or signed out. A failed refetch keeps
 * the last good `data`, so this keeps the last answer.
 */
export function useFixMyDay(): () => boolean {
  const query = useEntitlements();
  return () => query.data?.fixMyDay === true;
}

/**
 * The switch has been answered, so a `?fix=` link can stop waiting. Also true
 * when the query is not fetching at all (disabled, or held), so a link never
 * waits forever.
 */
export function useFixMyDayKnown(): () => boolean {
  const query = useEntitlements();
  return () => !query.isPending || query.fetchStatus !== "fetching";
}

/**
 * Flips the cached switch off when a Fix my day call answers `Unimplemented`
 * (a server that does not have it), without waiting for the next refetch.
 * Returns whether it was that error. A signed-out `null` stays `null`.
 */
export function noteFixMyDayOff(qc: QueryClient, err: unknown): boolean {
  if (!(err instanceof ConnectError) || err.code !== Code.Unimplemented) return false;
  qc.setQueryData<Entitlements | null>(entitlementsKey, (old) =>
    old ? { ...old, fixMyDay: false } : old,
  );
  return true;
}

/** Trip progress is on. False while loading or signed out; keeps the last answer. */
export function useTripProgress(): () => boolean {
  const query = useEntitlements();
  return () => query.data?.tripProgress === true;
}

/** The switch has been answered, so a link can stop waiting (as `useFixMyDayKnown`). */
export function useTripProgressKnown(): () => boolean {
  const query = useEntitlements();
  return () => !query.isPending || query.fetchStatus !== "fetching";
}

/**
 * Flips the cached switch off when a trip progress call answers `Unimplemented`.
 * Returns whether it was that error. A signed-out `null` stays `null`.
 */
export function noteTripProgressOff(qc: QueryClient, err: unknown): boolean {
  if (!(err instanceof ConnectError) || err.code !== Code.Unimplemented) return false;
  qc.setQueryData<Entitlements | null>(entitlementsKey, (old) =>
    old ? { ...old, tripProgress: false } : old,
  );
  return true;
}

/**
 * Whether the Finished stamp is drawn. A signed-out visitor (`null`) cannot read
 * the switch, so sees it whenever the server sent a finish (owner's P1); a
 * signed-in one follows `tripProgress`; still loading (`undefined`) draws nothing.
 */
export function stampShown(data: Entitlements | null | undefined): boolean {
  if (data === undefined) return false;
  return data === null ? true : data.tripProgress;
}

export function useTripStampShown(): () => boolean {
  const query = useEntitlements();
  return () => stampShown(query.data);
}
