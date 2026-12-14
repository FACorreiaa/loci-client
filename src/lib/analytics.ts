import { logger } from "./logger";

/**
 * Product analytics, kept behind one typed seam.
 *
 * The event names below are the launch plan's funnel. Adding a name here is a
 * deliberate act: an event nobody reads is noise, and a metric with no event is
 * a claim nobody can check.
 */
export type AnalyticsEvent =
  /** A stranger finished sign-up. Metric: stranger signups. */
  | "signup_completed"
  /** A generated itinerary reached its complete event. Metric: finished first itinerary. */
  | "itinerary_finished"
  /** A place was saved to a list or favourites. */
  | "poi_saved"
  /** Someone clicked through to checkout. */
  | "upgrade_clicked"
  /** A trip draft was successfully saved. */
  | "trip_saved"
  /** A trip export download was successfully created. */
  | "trip_exported"
  /** A review was successfully submitted. */
  | "review_submitted"
  /** A shareable content link was successfully generated. */
  | "share_link_created"
  /** A trip someone shared was copied into the viewer's own trips. */
  | "trip_copied"
  /** Two people became friends (request accepted or invite opened). */
  | "friend_added"
  /** Someone followed (or asked to follow) another person. */
  | "follow"
  /** Someone cheered a feed item. */
  | "cheer"
  /** The one-time reveal of achievements earned before they existed. */
  | "achievements_revealed"
  /** An invite link was sent or copied; `via` is sheet, copy, sms, whatsapp or facebook; `kind: "trip"` for a trip invite. */
  | "invite_shared"
  /** A trip invite link was opened (`signed_in`). Joins are counted server-side. */
  | "trip_invite_opened"
  /** An action earned points (`kind`: check_in | visit | trip_day, `points`). Same name as iOS. */
  | "points_awarded"
  /** A generated share link was copied to the clipboard. */
  | "share_link_copied"
  /** A field report was submitted. Metric: scout contributions, and how many corroborate. */
  | "place_claim_submitted"
  /** A new place was proposed. Metric: map growth from scouts. */
  | "place_submitted"
  /**
   * A search stream's connection dropped (not a server error). Properties:
   * `code`, `attempt`. Tells whether reconnects are rare or routine.
   */
  | "stream_transport_error"
  /**
   * The client's own stream mapping threw (a bare TypeError out of the
   * StreamChat reader). Property: `message`. A code bug, not a network drop.
   */
  | "stream_mapper_error"
  /** A trip recap was opened. kind: owner | shared. */
  | "recap_opened"
  /** The Find flights sheet opened. Properties: source, destination_iata?. Same name as iOS. */
  | "flight_search_opened"
  /** A flight search was built. Properties: source, origin_iata?, destination_iata?, has_return, passengers, cabin. */
  | "flight_search_built"
  /** A partner flight link was opened. Properties: source, provider, origin_iata?, destination_iata?. */
  | "flight_link_clicked"
  /** A recap was shared. kind: link | image. */
  | "recap_shared"
  /** Places were read from a shared link. source, places, resolved. Same name as iOS. */
  | "link_imported"
  /** The Discord invite was opened. surface: footer | support. Same name as iOS. */
  | "discord_link_clicked"
  /** A stop's Google Maps link was opened from an itinerary. has_trip. Same name as iOS. */
  | "itinerary_google_link_opened"
  /** A stop was moved or removed on the itinerary page. action: move | move_day | remove. */
  | "itinerary_stop_edited"
  /** A place was added on the itinerary page. method: search | link | named | eat_nearby | suggestion; known_place. */
  | "itinerary_stop_added"
  /** "Eat nearby" was opened for a stop. result_count, has_coords. */
  | "eat_nearby_opened"
  /** A change asked for in words on the itinerary page was confirmed. kind. */
  | "itinerary_change_applied"
  /** A hotel comparison report was shown. source, hotels, identified, has_verdict, has_pick, has_proposal, web_search_used, sources. */
  | "hotel_report_shown"
  /** "Add … to trip" was tapped on a report. source, via: proposal | picker, is_pick. */
  | "hotel_report_add_tapped"
  /** A report's hotel became a trip's stay. source, via, is_pick, identified. */
  | "stay_set_from_report"
  /** "Getting around from …" was shown for a stay. source, status, stops, day_starts, has_airport. */
  | "stay_transport_viewed"
  /** A Directions link from a stay was opened. source, kind: day | airport, mode?. */
  | "stay_directions_opened"
  /** The live day screen was shown for a trip day. access, stops, open, mode, start. */
  | "live_day_opened"
  /** A stop was ticked, skipped or reopened on the live day. status, via: row | arrival. */
  | "live_day_stop_marked"
  /** The live day's travel mode was changed. mode. */
  | "live_day_mode_changed"
  /** The live day's start was picked. kind: my_location | hotel | stop | place | map_point | default. */
  | "live_day_start_changed"
  /** Best order on the live day. outcome: offered | same | failed | taken | kept. */
  | "live_day_best_order"
  /** "Food & sights" on the live day's map was turned on or off. on. */
  | "live_day_places_toggled"
  /** A Fix my day chip ran. reason: the chip; role: owner | co_planner. */
  | "fix_day_tapped"
  /**
   * A Fix my day run ended. reason; outcome: applied | nothing | sent | cap |
   * conflict | off | refused | failed; changes: how many. No stops, no positions.
   */
  | "fix_day_finished";

export type AnalyticsProperties = Record<string, unknown>;

/** The slice of posthog-js this module uses, so tests need no browser. */
export interface AnalyticsClient {
  init: (key: string, options: Record<string, unknown>) => void;
  capture: (event: string, properties?: AnalyticsProperties) => void;
  captureException: (error: unknown) => void;
  identify: (id: string, properties?: AnalyticsProperties) => void;
  reset: () => void;
}

export interface AnalyticsConfig {
  key: string;
  host: string;
  tracingHeaders?: string[];
  client: AnalyticsClient;
}

let active: AnalyticsClient | null = null;
let pendingIdentity: { userId: string; properties?: AnalyticsProperties } | null = null;

/**
 * Start analytics if a key is configured.
 *
 * Without a key this is a no-op, which is the normal state in development and
 * in any fork: no key, no traffic, no silent failures. Safe to call more than
 * once; only the first call initialises.
 */
export function initAnalytics(config: AnalyticsConfig): void {
  if (active || !config.key) return;
  try {
    config.client.init(config.key, {
      api_host: config.host,
      capture_pageview: true,
      capture_exceptions: {
        capture_unhandled_errors: true,
        capture_unhandled_rejections: true,
        capture_console_errors: false,
      },
      persistence: "localStorage+cookie",
      ...(config.tracingHeaders?.length ? { tracing_headers: config.tracingHeaders } : {}),
    });
    active = config.client;
    if (pendingIdentity) {
      const { userId, properties } = pendingIdentity;
      pendingIdentity = null;
      identify(userId, properties);
    }
  } catch (error) {
    logger.warn("analytics init failed", error);
  }
}

/**
 * Record a funnel event.
 *
 * Events fired before init, including anything during server rendering, are
 * dropped rather than queued: a funnel event with no browser session behind it
 * cannot be attributed to anyone and would only inflate the counts.
 */
export function capture(event: AnalyticsEvent, properties?: AnalyticsProperties): void {
  if (!active) return;
  try {
    active.capture(event, properties);
  } catch (error) {
    // Analytics must never be the reason a user action fails.
    logger.warn("analytics capture failed", event, error);
  }
}

/** Send a boundary-caught exception with PostHog's Error Tracking metadata. */
export function captureException(error: unknown): void {
  if (!active) return;
  try {
    active.captureException(error);
  } catch (captureError) {
    logger.warn("analytics exception capture failed", captureError);
  }
}

/** Attach subsequent events to a known user. */
export function identify(userId: string, properties?: AnalyticsProperties): void {
  if (!active) {
    // Auth can restore before the dynamically loaded browser SDK is ready.
    // Retain only the current identity, never a queue of stale sessions.
    pendingIdentity = { userId, properties };
    return;
  }
  try {
    active.identify(userId, properties);
  } catch (error) {
    logger.warn("analytics identify failed", error);
  }
}

/** Forget the current user. Call on sign-out so sessions do not merge. */
export function resetIdentity(): void {
  pendingIdentity = null;
  if (!active) return;
  try {
    active.reset();
  } catch (error) {
    logger.warn("analytics reset failed", error);
  }
}

/** Test-only: clear module state between cases. */
export function __resetAnalyticsForTest(): void {
  active = null;
  pendingIdentity = null;
}
