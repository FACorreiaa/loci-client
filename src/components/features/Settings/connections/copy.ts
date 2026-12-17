/**
 * How Settings names and sells the connections page, in one place: the
 * settings tab, the page heading and the /mcp guide all read it from here.
 *
 * No product name in any of it, so a rename does not have to find these.
 */

/** The settings tab, the page heading, and what /mcp calls the page. */
export const ASSISTANT_LABEL = "Connect your AI assistant";

/** One line on what you get, under the label. */
export const ASSISTANT_SUBTITLE = "Plan trips from Claude, Muse or any MCP assistant.";

/** Where the label points readers who want more than the settings card. */
export const ASSISTANT_GUIDE_URL = "/mcp";

/**
 * Questions a connected assistant can answer, phrased the way people ask.
 *
 * Each one is served by a real tool in loci-connect-server
 * `internal/mcp/tools_*.go`; check that list before adding one. All three need
 * only a Read key.
 */
export const ASSISTANT_EXAMPLES = [
  // search_pois (query "rooftop bars" around a point the assistant resolves)
  "Find rooftop bars near Alfama in Lisbon.",
  // list_itineraries, then get_itinerary
  "What's on day 2 of my Porto itinerary?",
  // list_user_lists, then get_list
  "Which places are in my Lisbon food list?",
] as const;
