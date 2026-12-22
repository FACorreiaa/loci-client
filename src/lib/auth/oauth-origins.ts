/**
 * The site's own addresses, for handing an OAuth code from the popup to the
 * page that opened it.
 *
 * Google and Apple always return to OAUTH_CALLBACK_URL, one fixed address, so a
 * sign-in started on lugarly.com ends in a popup on lociai.fyi. Keep in step
 * with the custom domains in wrangler.jsonc.
 */
const SITE_ORIGINS = [
  "https://lociai.fyi",
  "https://www.lociai.fyi",
  "https://lugarly.com",
  "https://www.lugarly.com",
];

/** Origins that may trade an OAuth code with a page on `own`. Elsewhere (local, beta) only itself. */
export function oauthOrigins(own: string): string[] {
  return SITE_ORIGINS.includes(own) ? SITE_ORIGINS : [own];
}

/** Whether a message is the OAuth result from the popup this page opened. */
export function isOAuthReply(
  event: Pick<MessageEvent, "origin" | "source" | "data">,
  popup: Window,
  own: string,
): boolean {
  return (
    event.source === popup &&
    oauthOrigins(own).includes(event.origin) &&
    event.data?.type === "oauth-callback"
  );
}

/**
 * Sends the result to the opener. A popup cannot read which of our addresses
 * opened it, so it addresses each one; the browser delivers only the message
 * whose origin matches, and drops them all for a site that is not ours.
 */
export function postToOpener(opener: Pick<Window, "postMessage">, payload: unknown, own: string) {
  for (const origin of oauthOrigins(own)) opener.postMessage(payload, origin);
}
