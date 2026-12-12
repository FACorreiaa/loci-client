import type { LocalAlert } from "~/lib/api/localContext";

export interface POI {
  id: string;
  name: string;
  category: string;
  latitude: number | string;
  longitude: number | string;
  /** itinerary day index (0-based). Drives marker/route colour. */
  day?: number;
  /** 1-based stop number within the itinerary; falls back to array order. */
  seq?: number;
  /** What the pin says instead of its number (the live day's letters). */
  label?: string;
  /** The pin's colour instead of the day's. */
  color?: string;
  priority?: number;
  rating?: number;
  timeToSpend?: string;
  budget?: string;
  dogFriendly?: boolean;
}

export interface MapComponentProps {
  center: [number, number];
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  pointsOfInterest: POI[];
  style?: string;
  showRoutes?: boolean;
  /** Selected POI id — flies to + opens its popup + enlarges the marker. */
  selectedId?: string;
  /** Fired on single click of a point (light selection — syncs the list). */
  onSelect?: (poi: POI, index: number) => void;
  /** Fired on a deliberate "open" action (popup button) — opens detail. */
  onActivate?: (poi: POI, index: number) => void;
  /** Swap Mapbox light/dark basemap when color mode changes. Default true. */
  followColorMode?: boolean;
  /** When true, map fills container edge-to-edge (no inset radius). */
  fullBleed?: boolean;
  /** 3D camera + buildings + globe (Mapbox Standard). Default true. */
  enable3D?: boolean;
  /** Initial camera pitch in degrees. Defaults to 48 when enable3D, else 0. */
  pitch?: number;
  /** Auto camera fly-through of the itinerary stops on load. Default false. */
  cinematic?: boolean;
  /**
   * Live alerts for the destination. Only located ones (hazards) are drawn;
   * country-scoped ones like public holidays have no coordinates and belong in
   * the alert list, not on the map.
   */
  alerts?: LocalAlert[];
  /** Draw the alert overlay. Default true. */
  showAlerts?: boolean;
  /** Draw the itinerary stops. Default true. */
  showStops?: boolean;

  // ---- The live day. Every one is opt-in; left out, the map is as it was. ----

  /**
   * The route as real street lines, one per leg, drawn instead of nothing:
   * the straight per-day lines still come from `pointsOfInterest[].day`.
   */
  routeLegs?: MapRouteLeg[];
  /** Where the traveller is. Drawn as a dot; never moves the camera. */
  userDot?: { latitude: number; longitude: number } | null;
  /**
   * Points the camera frames along with the pins, as [longitude, latitude]:
   * somewhere that matters but is no pin (where the traveller is).
   */
  fitPoints?: [number, number][];
  /** When this changes the camera frames the pins again, unless the user has steered. */
  fitKey?: string;
  /** What `selectedId` holds: a pin's name (the default, as every older caller passes) or its id. */
  selectBy?: "name" | "id";
  /** Merge nearby pins into clusters. Default true. */
  cluster?: boolean;
  /** Open a field-note popup on the selected pin. Default true. */
  popups?: boolean;
  /** Mapbox's zoom and locate buttons. Default true. */
  controls?: boolean;
  /**
   * When the camera fits the pins again: on any change while the user has not
   * steered ("data", the default), or only when the set of pins changes ("ids").
   */
  refitOn?: "data" | "ids";
  /** Room to keep clear of the pins, e.g. under a sheet that covers the map. */
  cameraPadding?: { top?: number; bottom?: number; left?: number; right?: number };
  /** A tap on the map that hit no pin. */
  onMapClick?: (at: { latitude: number; longitude: number }) => void;
  /**
   * A finger held still on the map for half a second, or a right-click,
   * that hit no pin.
   */
  onMapHold?: (at: { latitude: number; longitude: number }) => void;
}

export interface MapRouteLeg {
  /** [longitude, latitude] pairs. */
  coordinates: [number, number][];
  /** An estimate or a leg to a doubted position. */
  dashed: boolean;
  /** Drawn lighter: a later leg, behind the one to walk now. */
  faint?: boolean;
}
