// When the first-run trip questionnaire is offered, and where sign-in lands.
// Its own module, apart from trip-setup.ts: after-sign-in.ts puts it in the chunk every route
// loads, and trip-setup.ts carries the questionnaire's option lists (the place-fact
// vocabulary), which only /trip-setup needs.

/**
 * The name the server gives the profile it creates for every new user (the
 * `AFTER INSERT ON users` trigger in migration 0008). Every account therefore
 * has at least one profile from its first second.
 */
export const SERVER_DEFAULT_PROFILE_NAME = "Default";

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
