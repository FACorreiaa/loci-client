import type { POI } from "~/lib/api/types";

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/**
 * The place behind a card, as the POI the add-to-trip button takes. Every
 * surface hands over a different shape (a detailed POI, a place summary, the
 * detail modal's item); they share name, coordinates and a description, which
 * is all a stop needs. Without a persisted id, a name or coordinates there is nothing to add,
 * so there is no POI and the card shows no button.
 */
export function toTripPoi(item: unknown): POI | undefined {
  if (typeof item !== "object" || item === null) return undefined;
  const o = item as Record<string, unknown>;
  const name = str(o.name);
  const latitude = num(o.latitude);
  const longitude = num(o.longitude);
  const id = str(o.id);
  if (!id || !name || latitude === undefined || longitude === undefined) return undefined;
  return {
    id,
    name,
    category: str(o.category) ?? "",
    description: str(o.description),
    description_poi: str(o.description_poi),
    latitude,
    longitude,
    city: str(o.city),
    address: str(o.address),
    recommendation_rationale: str(o.recommendation_rationale),
    recommendation_trace: o.recommendation_trace as POI["recommendation_trace"],
  };
}
