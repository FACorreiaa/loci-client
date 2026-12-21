// The first-run trip questionnaire (routes/trip-setup.tsx): what it sends and
// when it is offered. Pure, so the mapping is tested without the route.
//
// Bugs that lived here: the chips' display labels were sent as `interest_ids`
// (InvalidArgument on every submit with a selection); the pace and mobility
// values ("packed", "walking", "transit") were not the labels profile-enums
// knows, so both silently became ANY; and the first-run offer required zero
// profiles, which never happens because the server creates one per user.

import { EXCLUSIVE_TOKEN, type FieldOption, PLACE_FACT_VOCABULARY } from "./place-facts/vocabulary";

/** Curated chips, matched against the interest catalogue by name. */
export const TRIP_SETUP_INTERESTS = [
  "Food & Dining",
  "Art & Culture",
  "History",
  "Nature & Parks",
  "Nightlife",
  "Shopping",
  "Architecture",
  "Photography",
  "Local Culture",
  "Adventure",
  "Relaxation",
  "Family",
] as const;

export interface CatalogueInterest {
  id: string;
  name: string;
}

/** Catalogue ids for the chosen labels, in chip order; labels the catalogue lacks are dropped. */
export function interestIdsFor(
  labels: readonly string[],
  catalogue: readonly CatalogueInterest[],
): string[] {
  const byName = new Map(catalogue.map((i) => [i.name.trim().toLowerCase(), i.id]));
  const out: string[] = [];
  for (const label of labels) {
    const id = byName.get(label.trim().toLowerCase());
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * "No restrictions" on the dietary question. It clears the other picks and is
 * never sent: the prompt would read it as a diet called "none".
 */
export const NO_DIETARY_NEEDS = EXCLUSIVE_TOKEN;

/**
 * Dietary needs and vibes are free text on the server (`TEXT[]`, migration
 * 0008) and reach the itinerary prompt verbatim (getUserPreferencesPrompt).
 * There is no catalogue RPC for them, so the chips use the tokens the server's
 * place-fact vocabulary already speaks (placeintel/values.go, mirrored in
 * place-facts/vocabulary.ts): the same words a scout files about a place, so a
 * stated need and a reported fact line up.
 */
export const TRIP_SETUP_DIETARY: readonly FieldOption[] =
  PLACE_FACT_VOCABULARY.PLACE_FACT_FIELD_DIETARY.options.map((o) =>
    o.token === NO_DIETARY_NEEDS ? { ...o, label: "No restrictions" } : o,
  );

/** The place vibes, minus "touristy": a word for reporting a place, not one anybody asks for in a trip. */
export const TRIP_SETUP_VIBES: readonly FieldOption[] =
  PLACE_FACT_VOCABULARY.PLACE_FACT_FIELD_VIBE.options.filter((o) => o.token !== "touristy");

/** A tap on a dietary chip: "No restrictions" clears the rest, and any need clears it. */
export function toggleDietary(selection: readonly string[], token: string): string[] {
  if (selection.includes(token)) return selection.filter((t) => t !== token);
  if (token === NO_DIETARY_NEEDS) return [NO_DIETARY_NEEDS];
  return [...selection.filter((t) => t !== NO_DIETARY_NEEDS), token];
}

/** A tap on a vibe chip. No cap: the question is optional and every pick is a hint. */
export function toggleVibe(selection: readonly string[], token: string): string[] {
  return selection.includes(token) ? selection.filter((t) => t !== token) : [...selection, token];
}

/**
 * What goes in `dietary_needs`. Unanswered keeps what is stored (update
 * replaces lists wholesale); "No restrictions" clears it; otherwise the chosen
 * tokens in chip order, unknown ones dropped.
 */
export function dietaryNeedsFor(
  chosen: readonly string[] | undefined,
  stored: readonly string[] = [],
): string[] {
  if (chosen?.includes(NO_DIETARY_NEEDS)) return [];
  if (!chosen?.length) return [...stored];
  return TRIP_SETUP_DIETARY.map((o) => o.token).filter(
    (t) => t !== NO_DIETARY_NEEDS && chosen.includes(t),
  );
}

/** What goes in `preferred_vibes`: the chosen tokens in chip order, or what is stored when none were picked. */
export function vibesFor(
  chosen: readonly string[] | undefined,
  stored: readonly string[] = [],
): string[] {
  if (!chosen?.length) return [...stored];
  return TRIP_SETUP_VIBES.map((o) => o.token).filter((t) => chosen.includes(t));
}

/**
 * The travel styles the Travel profiles page (routes/profiles) keeps in the
 * same `preferred_vibes` list, as its first entry. The questionnaire's vibes
 * sit beside it, so that page reads its style as the first vibe that is one,
 * and writes the others back untouched instead of replacing the list.
 */
export const TRAVEL_STYLES = [
  "cultural",
  "culinary",
  "adventure",
  "relaxed",
  "family",
  "balanced",
] as const;

const isTravelStyle = (v: string): boolean => (TRAVEL_STYLES as readonly string[]).includes(v);

/** A stored vibes list split into the page's travel style ("balanced" when none) and every other vibe, in order. */
export function splitVibes(vibes: readonly string[] | null | undefined): {
  travelStyle: string;
  otherVibes: string[];
} {
  const list = vibes ?? [];
  return {
    travelStyle: list.find(isTravelStyle) ?? "balanced",
    otherVibes: list.filter((v) => !isTravelStyle(v)),
  };
}

/** Questionnaire value → the label profile-enums maps to a SearchPace (proto SEARCH_PACE_*). */
const PACE_LABEL: Record<string, string> = {
  relaxed: "relaxed",
  moderate: "moderate",
  packed: "fast",
};

/**
 * Questionnaire value → the label profile-enums maps to a TransportPreference
 * (proto TRANSPORT_PREFERENCE_WALK / _PUBLIC / _CAR). Step-free travel is
 * transit plus prefer_accessible_pois: the proto has no wheelchair mode, and
 * WALK would bias the plan towards long on-foot legs.
 */
const MOBILITY_LABEL: Record<string, string> = {
  walking: "walk",
  transit: "public",
  car: "car",
  wheelchair: "public",
};

export interface TripSetupInput {
  budget: string;
  pace: string;
  mobility: string;
  interests: readonly string[];
  catalogue: readonly CatalogueInterest[];
  /** Dietary tokens, or just NO_DIETARY_NEEDS; empty or absent when the question was passed over. */
  dietaryNeeds?: readonly string[];
  vibes?: readonly string[];
}

export interface TripSetupProfile {
  profile_name: string;
  is_default: boolean;
  budget_level: number;
  preferred_pace: string;
  preferred_transport: string;
  prefer_accessible_pois: boolean;
  interests: string[];
  preferred_vibes: string[];
  dietary_needs: string[];
}

export const TRIP_SETUP_PROFILE_NAME = "My Trip Profile";

/**
 * The name the server gives the profile it creates for every new user (the
 * `AFTER INSERT ON users` trigger in migration 0008). Every account therefore
 * has at least one profile from its first second.
 */
export const SERVER_DEFAULT_PROFILE_NAME = "Default";

/**
 * The default profile the first search will read. `stored` is the profile
 * being updated, whose dietary needs and vibes stand when those questions were
 * passed over.
 */
export function tripSetupProfile(
  input: TripSetupInput,
  stored: Pick<ExistingProfile, "preferred_vibes" | "dietary_needs"> = {},
): TripSetupProfile {
  return {
    profile_name: TRIP_SETUP_PROFILE_NAME,
    is_default: true,
    budget_level: Number(input.budget) || 2,
    preferred_pace: PACE_LABEL[input.pace] ?? "moderate",
    preferred_transport: MOBILITY_LABEL[input.mobility] ?? "walk",
    prefer_accessible_pois: input.mobility === "wheelchair",
    interests: interestIdsFor(input.interests, input.catalogue),
    preferred_vibes: vibesFor(input.vibes, stored.preferred_vibes ?? []),
    dietary_needs: dietaryNeedsFor(input.dietaryNeeds, stored.dietary_needs ?? []),
  };
}

/** The slice of a stored profile the first-run logic reads. */
export interface ExistingProfile {
  id: string;
  profile_name: string;
  is_default: boolean;
  preferred_vibes?: readonly string[] | null;
  dietary_needs?: readonly string[] | null;
  interests?: readonly { id: string }[] | null;
  tags?: readonly { id: string }[] | null;
}

export type TripSetupSave =
  | { mode: "create"; data: TripSetupProfile }
  | {
      mode: "update";
      profileId: string;
      data: TripSetupProfile & { tags: string[] };
    };

/**
 * Create or update. An account always has the server's default profile, so
 * creating would leave two: the untouched "Default" and "My Trip Profile".
 * The default profile is updated in place instead. The server replaces
 * list-valued fields wholesale on update, so tags are carried over, vibes and
 * dietary needs are carried over unless answered, and a name the user chose
 * is kept.
 */
export function tripSetupSave(
  input: TripSetupInput,
  existing: readonly ExistingProfile[],
): TripSetupSave {
  const target = existing.find((p) => p.is_default);
  if (!target) return { mode: "create", data: tripSetupProfile(input) };
  return {
    mode: "update",
    profileId: target.id,
    data: {
      ...tripSetupProfile(input, target),
      profile_name:
        target.profile_name && target.profile_name !== SERVER_DEFAULT_PROFILE_NAME
          ? target.profile_name
          : TRIP_SETUP_PROFILE_NAME,
      tags: (target.tags ?? []).map((t) => t.id),
    },
  };
}

/** Still exactly what the server created at sign-up: nothing a person chose. */
export function isUntouchedProfile(p: ExistingProfile): boolean {
  return (
    p.profile_name === SERVER_DEFAULT_PROFILE_NAME &&
    !p.interests?.length &&
    !p.tags?.length &&
    !p.preferred_vibes?.length &&
    !p.dietary_needs?.length
  );
}

/** localStorage key prefix: the questionnaire was shown (finished or skipped) to this user here. */
export const TRIP_SETUP_SEEN_KEY = "loci_trip_setup_seen";

export const tripSetupSeenKey = (userId: string): string => `${TRIP_SETUP_SEEN_KEY}:${userId}`;

/**
 * Offer the questionnaire once, to a brand-new account: never again after it
 * was seen, and never to an account that already has a profile someone
 * customised.
 */
export function shouldOfferTripSetup(args: {
  isNewUser: boolean;
  seen: string | null;
  profiles: readonly ExistingProfile[];
}): boolean {
  if (!args.isNewUser || args.seen) return false;
  return args.profiles.every(isUntouchedProfile);
}

/**
 * A same-origin path to continue to, or the fallback. Rejects absolute and
 * protocol-relative URLs (open redirect) and the auth and questionnaire routes
 * themselves (loops).
 */
export function safeNextPath(next: string | null | undefined, fallback = "/discover"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) {
    return fallback;
  }
  if (next.startsWith("/trip-setup") || next.startsWith("/auth/")) return fallback;
  return next;
}

export const tripSetupHref = (next?: string | null): string => {
  const path = next ? safeNextPath(next, "") : "";
  return path ? `/trip-setup?next=${encodeURIComponent(path)}` : "/trip-setup";
};

/**
 * Where a successful sign-in lands: where the user was headed (home when
 * nowhere), or, for a brand-new account, the questionnaire once and then
 * there. A failed profile read never blocks sign-in.
 */
export async function postSignInTarget(args: {
  isNewUser: boolean;
  seen: string | null;
  returnTo?: string | null;
  loadProfiles: () => Promise<readonly ExistingProfile[]>;
}): Promise<string> {
  const destination = args.returnTo || "/";
  if (!args.isNewUser || args.seen) return destination;
  // Someone joining a friend's trip came for that trip; the questionnaire
  // would stand between them and the Join button.
  if (destination.startsWith("/j/")) return destination;
  try {
    const profiles = await args.loadProfiles();
    return shouldOfferTripSetup({ isNewUser: true, seen: args.seen, profiles })
      ? tripSetupHref(args.returnTo)
      : destination;
  } catch {
    return destination;
  }
}

export function readTripSetupSeen(userId: string | undefined): string | null {
  if (!userId) return null;
  try {
    return localStorage.getItem(tripSetupSeenKey(userId));
  } catch {
    return null;
  }
}

export function markTripSetupSeen(userId: string | undefined): void {
  if (!userId) return;
  try {
    localStorage.setItem(tripSetupSeenKey(userId), "1");
  } catch {
    /* private mode */
  }
}
